import { CLOSED_STAGES, LOOM_CALLS, type Consent, type Contact, type NewOrder, type Outcome, type Plan, type Settings, type Stage } from '../types'
import { addDays, dayKey, endOfDay, fmtDate, half } from './dates'
import { addCallDays, atCallTime, calOf, nextCallDay } from './calendar'
import { openStatus } from './hours'

/** followup: a promised call. loom: one of the calls after the Loom. retry: next call of a round. new: first call of a round. */
export type QueueKind = 'followup' | 'loom' | 'retry' | 'new'

export interface QueueItem {
  contact: Contact
  kind: QueueKind
}

export const isOpen = (c: Contact) => !c.deleted && !CLOSED_STAGES.includes(c.stage)

export const calledToday = (c: Contact, now = new Date()) => !!c.lastCallAt && dayKey(c.lastCallAt) === dayKey(now)

/** Calling days between one call of a round and the next: call 2 the next calling day, then every other one. */
export const GAPS = [1, 2, 2, 2]
export const gapAfter = (callNo: number) => GAPS[Math.min(Math.max(callNo, 1), GAPS.length) - 1]

/** Calling days between the calls after the Loom. The first one is the next calling day. */
export const LOOM_GAP = 2

/** Calls 1, 3 and 5 in the morning, 2 and 4 in the afternoon, so each try lands at another time of day. */
export const halfOf = (callNo: number): 'am' | 'pm' => (callNo % 2 === 1 ? 'am' : 'pm')

/** Contacts not reached yet: they get a round of calls, then a pause, then another round. */
export const inRound = (c: Contact) => c.stage === 'new' || c.stage === 'attempted' || c.stage === 'paused'

/** Unanswered calls so far in this round. Records from before rounds existed use their attempts. */
export const stepOf = (c: Contact) => c.step ?? c.attempts

/** Number of the next call in the round. Coming back from a pause starts a new round. */
export const nextCallNo = (c: Contact) => (c.stage === 'paused' ? 1 : stepOf(c) + 1)

/** When a paused contact comes back: after the pause, on a calling day, in the morning. */
export const pauseEnd = (from: Date, s: Settings) => atCallTime(nextCallDay(addDays(from, s.pauseDays), calOf(s)), s, 'am')

export interface Limits {
  total: number
  fresh: number
}

/** Today's limits: the day's own change if there is one, else the settings. */
export const limitsFor = (s: Settings, plan?: Pick<Plan, 'total' | 'fresh'> | null): Limits => ({
  total: plan?.total ?? s.dailyTarget,
  fresh: plan?.fresh ?? s.dailyNew,
})

/**
 * Says when the two numbers don't fit together. Each new contact brings up to `rounds` calls
 * spread over two weeks, so from the second week n new a day means about n × rounds calls a day.
 */
export function fitNote(total: number, fresh: number, rounds: number): string | null {
  if (fresh > total) return `${fresh} new don't fit in ${total} calls a day.`
  if (fresh * (rounds - 1) > total)
    return `${fresh} new a day grow to about ${fresh * rounds} calls a day by the second week. With ${total}, tries come first, so about ${Math.floor(total / rounds)} new fit a day.`
  return null
}

/** Follow-ups due today or earlier, oldest first. */
export function dueFollowUps(contacts: Contact[], now = new Date()): Contact[] {
  const end = endOfDay(now).toISOString()
  return contacts
    .filter((c) => isOpen(c) && c.followUpAt && c.followUpAt <= end)
    .sort((a, b) => a.followUpAt!.localeCompare(b.followUpAt!))
}

/** The next calls of a round due today or earlier, oldest first. */
export function dueRetries(contacts: Contact[], now = new Date()): Contact[] {
  const end = endOfDay(now).toISOString()
  return contacts
    .filter((c) => isOpen(c) && c.stage !== 'paused' && !c.followUpAt && c.retryAt && c.retryAt <= end && !calledToday(c, now))
    .sort((a, b) => a.retryAt!.localeCompare(b.retryAt!))
}

/** Paused contacts whose pause is over. They start a new round and count as new. */
export function dueBack(contacts: Contact[], now = new Date()): Contact[] {
  const end = endOfDay(now).toISOString()
  return contacts
    .filter((c) => !c.deleted && c.stage === 'paused' && c.retryAt && c.retryAt <= end && !calledToday(c, now))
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
 * Picks today's tries and new contacts. Follow-ups are not stored in the plan: they are
 * always shown live. They count against the day's total first, then the tries of each
 * round, and new contacts fill what is left, up to the new-contacts limit.
 * Tries that don't fit stay due and come first on the next calling day.
 */
export function selectPlan(o: {
  followUpsDue: number
  retries: Contact[]
  /** Paused contacts back from their pause, oldest first. */
  back?: Contact[]
  fresh: Contact[]
  limits: Limits
  order: NewOrder
  listFilter: string[] | null
  date: Date
  /** Calls already made today. */
  calledToday?: number
  /** First calls of a round already made today. */
  freshCalledToday?: number
}): { ids: string[]; over: number } {
  const room = Math.max(0, o.limits.total - (o.calledToday ?? 0) - o.followUpsDue)
  const r = o.retries.slice(0, room)
  const freshRoom = Math.max(0, Math.min(o.limits.fresh - (o.freshCalledToday ?? 0), room - r.length))
  const back = (o.back ?? []).filter((c) => inLists(c, o.listFilter))
  const pool = o.fresh.filter((c) => c.stage === 'new' && isOpen(c) && inLists(c, o.listFilter))
  const n = [...back, ...orderNew(pool, o.order, dayKey(o.date))].slice(0, freshRoom)
  return { ids: [...r, ...n].map((c) => c.id), over: o.retries.length - r.length }
}

/** True when a try is meant for this half of the day (morning or afternoon). */
export const tryFitsNow = (c: Contact, now: Date) => !c.retryAt || half(new Date(c.retryAt)) === half(now)

/**
 * Order for a calling session: follow-ups due now, tries meant for this half of the day,
 * new contacts, tries meant for the other half, later follow-ups.
 * Places that are closed right now go after the open ones in each part.
 */
export function sessionOrder(items: QueueItem[], now = new Date()): QueueItem[] {
  const soon = new Date(now.getTime() + 15 * 60_000).toISOString()
  const group = (i: QueueItem) => {
    if (i.kind === 'followup' || i.kind === 'loom') return i.contact.followUpAt! <= soon ? 0 : 4
    if (i.kind === 'new') return 2
    return tryFitsNow(i.contact, now) ? 1 : 3
  }
  const part = (g: number) => (g === 4 ? 2 : g === 3 ? 1 : 0)
  const openRank = (c: Contact) => {
    const s = openStatus(c.hours, now).state
    return s === 'open' ? 0 : s === 'unknown' ? 1 : 2
  }
  return items
    .map((item, idx) => ({ item, idx, g: group(item) }))
    .sort((a, b) => part(a.g) - part(b.g) || openRank(a.item.contact) - openRank(b.item.contact) || a.g - b.g || a.idx - b.idx)
    .map((x) => x.item)
}

/** Works out the contact's new state after a call. Pure, so it can be tested. */
export function applyOutcome(
  c: Contact,
  outcome: Outcome,
  settings: Settings,
  opts: { now?: Date; followUpAt?: string; note?: string; consent?: Omit<Consent, 'at'> } = {},
): Contact {
  const now = opts.now ?? new Date()
  const cal = calOf(settings)
  const next: Contact = { ...c, attempts: c.attempts + 1, lastCallAt: now.toISOString(), lastOutcome: outcome }
  if (inRound(c)) next.step = nextCallNo(c)
  const warm: Stage[] = ['talked', 'interested', 'test', 'demo', 'proposal']
  const notes: string[] = []
  const setFollowUp = (stage: Stage) => {
    next.stage = stage
    next.followUpAt = opts.followUpAt ?? atCallTime(nextCallDay(now, cal, true), settings, 'am').toISOString()
    next.followUpNote = opts.note || undefined
    next.retryAt = undefined
  }
  switch (outcome) {
    // Only the receptionist answered: the round goes on, the note says who decides and when.
    case 'gatekeeper':
    case 'no_answer':
    case 'busy': {
      if (c.stage === 'loom') {
        // After the Loom the clinic gets LOOM_CALLS calls, morning and afternoon in turn.
        // After the last unanswered one it rests like a round with no answer, then starts again as new.
        const k = (c.loomCalls ?? 0) + 1
        next.loomCalls = k
        if (k >= LOOM_CALLS) {
          next.stage = 'paused'
          next.followUpAt = undefined
          next.followUpNote = undefined
          next.retryAt = pauseEnd(now, settings).toISOString()
        } else {
          next.followUpAt = atCallTime(addCallDays(now, LOOM_GAP, cal), settings, halfOf(k + 1)).toISOString()
          next.retryAt = undefined
        }
        break
      }
      if (warm.includes(c.stage)) {
        // A warm lead who did not pick up: keep it as a follow-up, next calling day, at the other time of day.
        next.followUpAt = atCallTime(nextCallDay(now, cal, true), settings, half(now) === 'am' ? 'pm' : 'am').toISOString()
        break
      }
      next.followUpAt = undefined
      const no = next.step ?? 1
      next.step = no
      if (no >= settings.maxAttempts) {
        // The round is over with no answer: rest, then start a new round.
        next.stage = 'paused'
        next.retryAt = pauseEnd(now, settings).toISOString()
      } else {
        next.stage = 'attempted'
        next.retryAt = atCallTime(addCallDays(now, gapAfter(no), cal), settings, halfOf(no + 1)).toISOString()
      }
      break
    }
    case 'callback':
      setFollowUp((['interested', 'test', 'loom', 'demo', 'proposal'] as Stage[]).includes(c.stage) ? c.stage : 'talked')
      break
    case 'test': {
      // A new test after an earlier one: what the earlier one got goes into the notes, so nothing is lost.
      const earlier = [
        c.testSentAt && `test sent ${fmtDate(c.testSentAt, { day: 'numeric', month: 'short' })}`,
        c.testReply && `their reply: ${c.testReply}`,
        c.loomAt && `Loom sent ${fmtDate(c.loomAt, { day: 'numeric', month: 'short' })}`,
        c.loomUrl,
      ].filter(Boolean)
      if (earlier.length) notes.push(`Earlier test: ${earlier.join('; ')}`)
      next.testReply = undefined
      next.loomUrl = undefined
      next.loomAt = undefined
      next.loomCalls = undefined
      // They agreed to the test as a patient, the video and a call after. Next: send the test message.
      next.stage = 'test'
      next.consent = { who: '', channel: 'WhatsApp', to: '', ...opts.consent, at: now.toISOString() }
      next.testSentAt = undefined
      next.followUpAt = undefined
      next.followUpNote = undefined
      next.retryAt = undefined
      break
    }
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
  if (opts.note) notes.unshift(opts.note)
  if (notes.length) {
    const stamp = fmtDate(now, { day: 'numeric', month: 'short' })
    next.notes = [...notes.map((x) => `${stamp}: ${x}`), c.notes].filter(Boolean).join('\n')
  }
  return next
}
