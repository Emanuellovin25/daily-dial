import { CLOSED_STAGES, type Contact, type NewOrder, type Outcome, type Settings, type Stage } from '../types'
import { addBusinessDays, atTime, dayKey, endOfDay } from './dates'
import { openStatus } from './hours'

export type QueueKind = 'followup' | 'retry' | 'new'

export interface QueueItem {
  contact: Contact
  kind: QueueKind
}

export const isOpen = (c: Contact) => !c.deleted && !CLOSED_STAGES.includes(c.stage)

export const calledToday = (c: Contact, now = new Date()) => !!c.lastCallAt && dayKey(c.lastCallAt) === dayKey(now)

/** Follow-ups due today or earlier, oldest first. */
export function dueFollowUps(contacts: Contact[], now = new Date()): Contact[] {
  const end = endOfDay(now).toISOString()
  return contacts
    .filter((c) => isOpen(c) && c.followUpAt && c.followUpAt <= end)
    .sort((a, b) => a.followUpAt!.localeCompare(b.followUpAt!))
}

export function dueRetries(contacts: Contact[], settings: Settings, now = new Date()): Contact[] {
  const end = endOfDay(now).toISOString()
  return contacts
    .filter(
      (c) =>
        isOpen(c) &&
        !c.followUpAt &&
        c.retryAt &&
        c.retryAt <= end &&
        c.attempts < settings.maxAttempts &&
        !calledToday(c, now),
    )
    .sort((a, b) => a.retryAt!.localeCompare(b.retryAt!))
}

const tierScore = (t?: string) => {
  if (!t) return 99
  const m = t.toUpperCase().match(/^([A-Z])(\d*)/)
  return m ? (m[1].charCodeAt(0) - 64) * 10 + Number(m[2] || 0) : 99
}

/** Deterministic shuffle so "random" order stays the same for the whole day. */
function seeded(seed: string) {
  let h = 2166136261
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

export function orderNew(contacts: Contact[], order: NewOrder, seed: string): Contact[] {
  const arr = [...contacts]
  if (order === 'random') {
    const rnd = seeded(seed)
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }
  if (order === 'best') {
    return arr.sort(
      (a, b) =>
        tierScore(a.tier) - tierScore(b.tier) ||
        (b.reviews ?? 0) - (a.reviews ?? 0) ||
        (b.rating ?? 0) - (a.rating ?? 0) ||
        a.rank - b.rank,
    )
  }
  // File order, alternating between lists: row 1 of each list, then row 2, …
  return arr.sort((a, b) => a.rank - b.rank || (a.listIds[0] ?? '').localeCompare(b.listIds[0] ?? ''))
}

export const inLists = (c: Contact, filter: string[] | null) => !filter || c.listIds.some((l) => filter.includes(l))

/**
 * Picks today's retries and new contacts. Follow-ups are not stored in the plan:
 * they are always shown live, and they count against the target first.
 */
export function selectPlan(opts: {
  followUpsDue: number
  retries: Contact[]
  fresh: Contact[]
  settings: Settings
  listFilter: string[] | null
  date: Date
  alreadyCalled?: number
}): string[] {
  const { followUpsDue, retries, fresh, settings, listFilter, date } = opts
  const fill = Math.max(0, settings.dailyTarget - followUpsDue - (opts.alreadyCalled ?? 0))
  const r = retries.slice(0, Math.ceil(fill / 2))
  const pool = fresh.filter((c) => c.stage === 'new' && isOpen(c) && inLists(c, listFilter))
  const n = orderNew(pool, settings.newOrder, dayKey(date)).slice(0, fill - r.length)
  return [...r, ...n].map((c) => c.id)
}

/** Order for a calling session: due follow-ups, retries, new; places that are closed right now go last. */
export function sessionOrder(items: QueueItem[], now = new Date()): QueueItem[] {
  const soon = new Date(now.getTime() + 15 * 60_000).toISOString()
  const group = (i: QueueItem) => {
    if (i.kind === 'followup') return i.contact.followUpAt! <= soon ? 0 : 3
    return i.kind === 'retry' ? 1 : 2
  }
  const openRank = (c: Contact) => {
    const s = openStatus(c.hours, now).state
    return s === 'open' ? 0 : s === 'unknown' ? 1 : 2
  }
  return items
    .map((item, idx) => ({ item, idx }))
    .sort(
      (a, b) =>
        Number(group(a.item) === 3) - Number(group(b.item) === 3) ||
        openRank(a.item.contact) - openRank(b.item.contact) ||
        group(a.item) - group(b.item) ||
        a.idx - b.idx,
    )
    .map((x) => x.item)
}

/** Works out the contact's new state after a call. Pure, so it can be tested. */
export function applyOutcome(
  c: Contact,
  outcome: Outcome,
  settings: Settings,
  opts: { now?: Date; followUpAt?: string; note?: string } = {},
): Contact {
  const now = opts.now ?? new Date()
  const next: Contact = { ...c, attempts: c.attempts + 1, lastCallAt: now.toISOString(), lastOutcome: outcome }
  const warm: Stage[] = ['talked', 'interested', 'demo']
  const setFollowUp = (stage: Stage) => {
    next.stage = stage
    next.followUpAt = opts.followUpAt ?? atTime(addBusinessDays(now, 1), '10:00').toISOString()
    next.followUpNote = opts.note || undefined
    next.retryAt = undefined
  }
  switch (outcome) {
    case 'no_answer':
    case 'busy': {
      if (warm.includes(c.stage)) {
        // A warm lead who did not pick up: keep it as a follow-up, try again next working day.
        next.followUpAt = atTime(addBusinessDays(now, 1), '10:00').toISOString()
        break
      }
      next.stage = 'attempted'
      next.followUpAt = undefined
      if (next.attempts >= settings.maxAttempts) {
        next.stage = 'lost'
        next.retryAt = undefined
      } else {
        // Same time slot next time is likely to fail again, so shift by a few hours.
        const day = addBusinessDays(now, Math.max(1, settings.retryGapDays))
        day.setHours(now.getHours() < 13 ? 16 : 10, 0, 0, 0)
        next.retryAt = day.toISOString()
      }
      break
    }
    case 'gatekeeper':
    case 'callback':
      setFollowUp(c.stage === 'interested' || c.stage === 'demo' ? c.stage : 'talked')
      break
    case 'interested':
      setFollowUp('interested')
      break
    case 'demo':
      setFollowUp('demo')
      break
    case 'not_interested':
    case 'dnc':
    case 'wrong_number':
      next.stage = outcome === 'dnc' ? 'dnc' : outcome === 'wrong_number' ? 'invalid' : 'lost'
      next.followUpAt = undefined
      next.followUpNote = undefined
      next.retryAt = undefined
      break
  }
  if (opts.note) {
    const stamp = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    next.notes = [`${stamp}: ${opts.note}`, c.notes].filter(Boolean).join('\n')
  }
  return next
}
