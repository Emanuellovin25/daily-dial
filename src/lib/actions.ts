import { db, getSettings, save, saveOne } from '../db'
import type { Call, CallList, Consent, Contact, ListKind, Outcome, Plan } from '../types'
import { dayKey, fmtDate, iso, startOfDay, uid } from './dates'
import { calOf, isCallDay } from './calendar'
import type { ParsedRow } from './importer'
import { ready } from './migrate'
import { loomDue, waitsForLoom } from './pipeline'
import {
  applyOutcome,
  calledToday,
  dueBack,
  dueFollowUps,
  dueRetries,
  inLists,
  inRound,
  isOpen,
  limitsFor,
  nextCallNo,
  selectPlan,
  type Limits,
  type QueueItem,
} from './queue'

/** Contacts worth looking at for today's queue (indexed queries, not the whole table). */
async function activeCandidates(): Promise<Contact[]> {
  await ready()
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

/** What a rebuild can change. A null limit goes back to the settings. */
export type PlanChange = Partial<{ listFilter: string[] | null; total: number | null; fresh: number | null; anyway: boolean }>

/** Calls made today, and how many of them were the first call of a round. */
async function todayCallCounts(now: Date) {
  const calls = (await db.calls.where('at').aboveOrEqual(startOfDay(now).toISOString()).toArray()).filter((c) => !c.deleted)
  return { all: calls.length, first: calls.filter((c) => c.step === 1).length }
}

/** Creates today's plan once; later calls return the stored one. Pass a change to rebuild it. */
export async function ensurePlan(now = new Date(), change?: PlanChange): Promise<Plan> {
  const id = dayKey(now)
  const existing = await db.plans.get(id)
  // Plans made by an older version have no `over` count: rebuild those once with today's rules.
  if (existing && !existing.deleted && !change && existing.over !== undefined) return existing
  const settings = await getSettings()
  const base = existing && !existing.deleted ? existing : undefined
  const listFilter = change && 'listFilter' in change ? change.listFilter! : (base?.listFilter ?? (await activeListIds()))
  const pick = (k: 'total' | 'fresh') => (change && k in change ? (change[k] ?? undefined) : base?.[k])
  const total = pick('total')
  const fresh = pick('fresh')
  const anyway = change?.anyway ?? base?.anyway
  const plan: Plan = { id, updatedAt: iso(), contactIds: [], listFilter, total, fresh, anyway, over: 0 }
  // When rebuilding, keep the people already called today in the plan so progress is not lost.
  const keep = base ? await calledTodayIds(base.contactIds, now) : []
  if (anyway || isCallDay(now, calOf(settings))) {
    const candidates = await activeCandidates()
    const counts = await todayCallCounts(now)
    const newOnes = await db.contacts.where('stage').equals('new').toArray()
    const picked = selectPlan({
      followUpsDue: dueFollowUps(candidates, now).filter((c) => !calledToday(c, now)).length,
      retries: dueRetries(candidates, now),
      back: dueBack(candidates, now),
      fresh: newOnes.filter((c) => !keep.includes(c.id)),
      limits: limitsFor(settings, plan),
      order: settings.newOrder,
      listFilter,
      date: now,
      calledToday: counts.all,
      freshCalledToday: counts.first,
    })
    plan.contactIds = [...keep, ...picked.ids]
    plan.over = picked.over
  } else plan.contactIds = keep
  await saveOne('plans', plan)
  return plan
}

async function calledTodayIds(ids: string[], now: Date) {
  const rows = await db.contacts.bulkGet(ids)
  return rows.filter((c): c is Contact => !!c && calledToday(c, now)).map((c) => c.id)
}

/** Adds n more new contacts to today, beyond the limits. Returns how many were added. */
export async function addMoreToPlan(n: number, now = new Date()): Promise<number> {
  const plan = await ensurePlan(now)
  const settings = await getSettings()
  const fresh = await db.contacts.where('stage').equals('new').toArray()
  const taken = new Set(plan.contactIds)
  const picked = selectPlan({
    followUpsDue: 0,
    retries: [],
    fresh: fresh.filter((c) => !taken.has(c.id) && inLists(c, plan.listFilter)),
    limits: { total: n, fresh: n },
    order: settings.newOrder,
    listFilter: plan.listFilter,
    date: new Date(now.getTime() + plan.contactIds.length), // different seed so "random" gives new people
  })
  await saveOne('plans', { ...plan, contactIds: [...plan.contactIds, ...picked.ids] })
  return picked.ids.length
}

export interface TodayData {
  plan: Plan
  limits: Limits
  followUps: Contact[]
  /** Follow-ups first (promised calls and the calls after the Loom), then tries and new contacts. */
  queue: QueueItem[]
  /** Clinics that agreed to the test; the message is not sent yet. */
  tests: Contact[]
  /** Tests sent long enough ago: the Loom is due. */
  looms: Contact[]
  /** Tests sent, Loom not due yet. */
  loomsLater: Contact[]
  done: Contact[]
  /** Calls made today. */
  calls: number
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
    ...followUps.map((c) => ({ contact: c, kind: c.stage === 'loom' ? ('loom' as const) : ('followup' as const) })),
    ...planned
      .filter((c) => !followIds.has(c.id) && !calledToday(c, now) && isOpen(c))
      .map((c) => ({ contact: c, kind: c.stage === 'new' || c.stage === 'paused' ? ('new' as const) : ('retry' as const) })),
  ]
  const todayCalls = (await db.calls.where('at').aboveOrEqual(startOfDay(now).toISOString()).toArray()).filter((c) => !c.deleted)
  const doneIds = [...new Set(todayCalls.map((c) => c.contactId))]
  const done = (await db.contacts.bulkGet(doneIds)).filter((c): c is Contact => !!c && !c.deleted)
  const testing = (await db.contacts.where('stage').equals('test').toArray()).filter((c) => !c.deleted)
  const byConsent = (a: Contact, b: Contact) => (a.consent?.at ?? a.createdAt).localeCompare(b.consent?.at ?? b.createdAt)
  const bySent = (a: Contact, b: Contact) => (a.testSentAt ?? '').localeCompare(b.testSentAt ?? '')
  return {
    plan,
    limits: limitsFor(await getSettings(), plan),
    followUps,
    queue,
    tests: testing.filter((c) => !c.testSentAt).sort(byConsent),
    looms: testing.filter((c) => loomDue(c, now)).sort(bySent),
    loomsLater: testing.filter((c) => waitsForLoom(c) && !loomDue(c, now)).sort(bySent),
    done,
    calls: todayCalls.length,
  }
}

/** What the call screen collects besides the result. */
export interface CallDetails {
  note?: string
  followUpAt?: string
  /** Spoke to the person who decides. */
  dm?: boolean
  /** Why they said no. */
  reason?: string
  consent?: Omit<Consent, 'at'>
}

export interface Undo {
  before: Contact
  callId: string
}

export async function logCall(
  contact: Contact,
  outcome: Outcome,
  opts: CallDetails & { sessionId?: string } = {},
): Promise<Undo> {
  const settings = await getSettings()
  const now = new Date()
  const next = applyOutcome(contact, outcome, settings, { now, followUpAt: opts.followUpAt, note: opts.note, consent: opts.consent })
  const call: Call = {
    id: uid(),
    updatedAt: iso(),
    contactId: contact.id,
    at: now.toISOString(),
    outcome,
    note: opts.note || undefined,
    sessionId: opts.sessionId,
    step: inRound(contact) ? nextCallNo(contact) : undefined,
    dm: opts.dm || undefined,
    reason: opts.reason || undefined,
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

/** "Reformas", or "Reformas · 24 Dec" when there is already a list with that name. */
export function freeListName(name: string, taken: string[], now = new Date()): string {
  if (!taken.includes(name)) return name
  const dated = `${name} · ${fmtDate(now, { day: 'numeric', month: 'short' })}`
  let out = dated
  for (let i = 2; taken.includes(out); i++) out = `${dated} (${i})`
  return out
}

export async function importRows(listName: string, source: string, rows: ParsedRow[], kind: ListKind = 'clinic') {
  const list: CallList = { id: uid(), updatedAt: iso(), name: listName, source, kind, active: true, createdAt: iso() }
  // Looking up thousands of numbers one by one is slower than reading the whole table once.
  const existing = rows.length > 500 ? await db.contacts.toArray() : await db.contacts.where('phone').anyOf(rows.map((r) => r.phone)).toArray()
  const byPhone = new Map(existing.filter((c) => !c.deleted).map((c) => [c.phone, c]))
  // Every number of a business that asked not to be called, so it can't come back under its second number.
  const blocked = new Map<string, Contact>()
  for (const c of await db.contacts.where('stage').equals('dnc').toArray()) if (!c.deleted) for (const p of [c.phone, ...(c.phones ?? [])]) blocked.set(p, c)
  const out = new Map<string, Contact>()
  let merged = 0
  let dupesInFile = 0
  let refused = 0
  rows.forEach((row, i) => {
    const no = [row.phone, ...(row.phones ?? [])].map((p) => blocked.get(p)).find(Boolean)
    const r = no ? { ...row, phone: no.phone } : row
    const prev = out.get(r.phone) ?? byPhone.get(r.phone) ?? no
    if (prev) {
      if (out.has(r.phone)) dupesInFile++
      else if (no) refused++
      else merged++
      const c: Contact = { ...prev, listIds: [...new Set([...prev.listIds, list.id])] }
      const phones = [...new Set([...(prev.phones ?? []), row.phone, ...(row.phones ?? [])])].filter((p) => p !== prev.phone)
      if (phones.length) c.phones = phones
      // Fill gaps only; never overwrite what is already there.
      for (const k of ['person', 'email', 'hook', 'website', 'area', 'address', 'rating', 'reviews', 'hours', 'tier'] as const) {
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
      phones: r.phones,
      kind,
      company: r.company,
      person: r.person,
      email: r.email,
      hook: r.hook,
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
      step: 0,
      source,
    })
  })
  await saveOne('lists', list)
  const all = [...out.values()]
  for (let i = 0; i < all.length; i += 2000) await save('contacts', all.slice(i, i + 2000))
  await ensurePlan(new Date(), { listFilter: await activeListIds() })
  return { list, added: all.length - merged - refused, merged, dupesInFile, refused }
}

/** Changes who a list is for, and with it the scripts and default deal value of its contacts. */
export async function setListKind(listId: string, kind: ListKind) {
  const list = await db.lists.get(listId)
  if (!list) return
  await saveOne('lists', { ...list, kind })
  const members = await db.contacts.where('listIds').equals(listId).filter((c) => !c.deleted && c.kind !== kind).toArray()
  for (let i = 0; i < members.length; i += 2000)
    await save(
      'contacts',
      members.slice(i, i + 2000).map((c) => ({ ...c, kind })),
    )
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
    step: 0,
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
