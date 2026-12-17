import { db, getSettings, save, saveOne } from '../db'
import type { Call, CallList, Contact, Outcome, Plan } from '../types'
import { dayKey, iso, uid } from './dates'
import type { ParsedRow } from './importer'
import { applyOutcome, calledToday, dueFollowUps, dueRetries, inLists, isOpen, selectPlan, type QueueItem } from './queue'

/** Contacts worth looking at for today's queue (indexed queries, not the whole table). */
async function activeCandidates(): Promise<Contact[]> {
  const [withFollowUp, withRetry] = await Promise.all([
    db.contacts.where('followUpAt').above('').toArray(),
    db.contacts.where('retryAt').above('').toArray(),
  ])
  const map = new Map<string, Contact>()
  for (const c of [...withFollowUp, ...withRetry]) map.set(c.id, c)
  return [...map.values()].filter(isOpen)
}

export async function activeListIds(): Promise<string[]> {
  const lists = await db.lists.toArray()
  return lists.filter((l) => !l.deleted && l.active).map((l) => l.id)
}

/** Creates today's plan once; later calls return the stored one. */
export async function ensurePlan(now = new Date(), force?: { listFilter: string[] | null }): Promise<Plan> {
  const id = dayKey(now)
  const existing = await db.plans.get(id)
  if (existing && !existing.deleted && !force) return existing
  const settings = await getSettings()
  const listFilter = force ? force.listFilter : await activeListIds()
  const candidates = await activeCandidates()
  const followUps = dueFollowUps(candidates, now)
  const retries = dueRetries(candidates, settings, now)
  const fresh = await db.contacts.where('stage').equals('new').toArray()
  // When rebuilding, keep the people already called today in the plan so progress is not lost.
  const keep = existing && force ? await calledTodayIds(existing.contactIds, now) : []
  const picked = selectPlan({
    followUpsDue: followUps.filter((c) => !calledToday(c, now)).length,
    retries,
    fresh: fresh.filter((c) => !keep.includes(c.id)),
    settings,
    listFilter,
    date: now,
    alreadyCalled: keep.length,
  })
  const plan: Plan = { id, updatedAt: iso(), contactIds: [...keep, ...picked], listFilter }
  await saveOne('plans', plan)
  return plan
}

async function calledTodayIds(ids: string[], now: Date) {
  const rows = await db.contacts.bulkGet(ids)
  return rows.filter((c): c is Contact => !!c && calledToday(c, now)).map((c) => c.id)
}

export async function addMoreToPlan(n: number, now = new Date()) {
  const plan = await ensurePlan(now)
  const settings = await getSettings()
  const fresh = await db.contacts.where('stage').equals('new').toArray()
  const taken = new Set(plan.contactIds)
  const picked = selectPlan({
    followUpsDue: 0,
    retries: [],
    fresh: fresh.filter((c) => !taken.has(c.id) && inLists(c, plan.listFilter)),
    settings: { ...settings, dailyTarget: n },
    listFilter: plan.listFilter,
    date: new Date(now.getTime() + plan.contactIds.length), // different seed so "random" gives new people
  })
  await saveOne('plans', { ...plan, contactIds: [...plan.contactIds, ...picked] })
}

export interface TodayData {
  plan: Plan
  followUps: Contact[]
  queue: QueueItem[]
  done: Contact[]
}

/** Read-only, so it can run inside a live query. Returns null until ensurePlan() has run today. */
export async function loadToday(now = new Date()): Promise<TodayData | null> {
  const plan = await db.plans.get(dayKey(now))
  if (!plan || plan.deleted) return null
  const candidates = await activeCandidates()
  const followUps = dueFollowUps(candidates, now)
  const planned = (await db.contacts.bulkGet(plan.contactIds)).filter((c): c is Contact => !!c && !c.deleted)
  const followIds = new Set(followUps.map((c) => c.id))
  const queue: QueueItem[] = [
    ...followUps.map((c) => ({ contact: c, kind: 'followup' as const })),
    ...planned
      .filter((c) => !followIds.has(c.id) && !calledToday(c, now) && isOpen(c))
      .map((c) => ({ contact: c, kind: c.stage === 'new' ? ('new' as const) : ('retry' as const) })),
  ]
  const todayCalls = await db.calls.where('at').aboveOrEqual(new Date(dayKey(now) + 'T00:00:00').toISOString()).toArray()
  const doneIds = [...new Set(todayCalls.filter((c) => !c.deleted).map((c) => c.contactId))]
  const done = (await db.contacts.bulkGet(doneIds)).filter((c): c is Contact => !!c && !c.deleted)
  return { plan, followUps, queue, done }
}

export interface Undo {
  before: Contact
  callId: string
}

export async function logCall(
  contact: Contact,
  outcome: Outcome,
  opts: { note?: string; followUpAt?: string; sessionId?: string } = {},
): Promise<Undo> {
  const settings = await getSettings()
  const now = new Date()
  const next = applyOutcome(contact, outcome, settings, { now, followUpAt: opts.followUpAt, note: opts.note })
  const call: Call = {
    id: uid(),
    updatedAt: iso(),
    contactId: contact.id,
    at: now.toISOString(),
    outcome,
    note: opts.note || undefined,
    sessionId: opts.sessionId,
  }
  await saveOne('contacts', next)
  await saveOne('calls', call)
  if (opts.sessionId) {
    const s = await db.sessions.get(opts.sessionId)
    if (s) await saveOne('sessions', { ...s, calls: s.calls + 1 })
  }
  return { before: contact, callId: call.id }
}

export async function undoCall(u: Undo, sessionId?: string) {
  await saveOne('contacts', { ...u.before })
  const call = await db.calls.get(u.callId)
  if (call) await saveOne('calls', { ...call, deleted: 1 as const })
  if (sessionId) {
    const s = await db.sessions.get(sessionId)
    if (s) await saveOne('sessions', { ...s, calls: Math.max(0, s.calls - 1) })
  }
}

export async function importRows(listName: string, source: string, rows: ParsedRow[]) {
  const list: CallList = { id: uid(), updatedAt: iso(), name: listName, source, active: true, createdAt: iso() }
  const existing = await db.contacts.where('phone').anyOf(rows.map((r) => r.phone)).toArray()
  const byPhone = new Map(existing.filter((c) => !c.deleted).map((c) => [c.phone, c]))
  const out = new Map<string, Contact>()
  let merged = 0
  let dupesInFile = 0
  rows.forEach((r, i) => {
    const prev = out.get(r.phone) ?? byPhone.get(r.phone)
    if (prev) {
      if (out.has(r.phone)) dupesInFile++
      else merged++
      const c: Contact = { ...prev, listIds: [...new Set([...prev.listIds, list.id])] }
      // Fill gaps only; never overwrite what is already there.
      for (const k of ['person', 'website', 'area', 'address', 'rating', 'reviews', 'hours', 'tier'] as const) {
        if (c[k] === undefined && r[k] !== undefined) (c as unknown as Record<string, unknown>)[k] = r[k]
      }
      c.extras = { ...r.extras, ...prev.extras }
      out.set(r.phone, c)
      return
    }
    out.set(r.phone, {
      id: uid(),
      updatedAt: iso(),
      createdAt: iso(),
      phone: r.phone,
      company: r.company,
      person: r.person,
      website: r.website,
      area: r.area,
      address: r.address,
      rating: r.rating,
      reviews: r.reviews,
      hours: r.hours,
      tier: r.tier,
      notes: r.notes,
      extras: r.extras,
      listIds: [list.id],
      rank: i,
      stage: 'new',
      attempts: 0,
      source,
    })
  })
  await saveOne('lists', list)
  const all = [...out.values()]
  for (let i = 0; i < all.length; i += 2000) await save('contacts', all.slice(i, i + 2000))
  await ensurePlan(new Date(), { listFilter: await activeListIds() })
  return { list, added: all.length - merged, merged, dupesInFile }
}

/** Removes a list. Contacts only in this list and never called are erased; the rest just leave the list. */
export async function deleteList(listId: string) {
  const list = await db.lists.get(listId)
  if (!list) return
  const members = await db.contacts.where('listIds').equals(listId).toArray()
  const changed: Contact[] = []
  for (const c of members) {
    const rest = c.listIds.filter((l) => l !== listId)
    if (!rest.length && c.attempts === 0) changed.push(tombstone(c))
    else changed.push({ ...c, listIds: rest })
  }
  for (let i = 0; i < changed.length; i += 2000) await save('contacts', changed.slice(i, i + 2000))
  await saveOne('lists', { ...list, deleted: 1 as const })
}

/** GDPR erasure: keeps only an empty marker so other devices also delete it. */
export function tombstone(c: Contact): Contact {
  return {
    id: c.id,
    updatedAt: iso(),
    deleted: 1,
    phone: '',
    company: '',
    extras: {},
    listIds: [],
    rank: 0,
    stage: 'invalid',
    attempts: 0,
    createdAt: c.createdAt,
  }
}

export async function eraseContact(c: Contact) {
  await saveOne('contacts', tombstone(c))
  const calls = await db.calls.where('contactId').equals(c.id).toArray()
  await save(
    'calls',
    calls.map((x) => ({ ...x, note: undefined, deleted: 1 as const })),
  )
}
