import { LOOM_CALLS, STAGE_LABEL, type Contact, type ListKind, type Settings, type Stage } from '../types'
import { addDays, fmtDate, fmtWhen, startOfDay } from './dates'
import { addCallDays, atCallTime, calOf, nextCallDay } from './calendar'
import { safeUrl } from './importer'

/**
 * The deal stages, in order. A clinic enters the pipeline when it asks for a call-back or is
 * interested, and leaves it when it signs (Client) or says no (Lost, Do not call).
 */
export const PIPELINE = [
  { stage: 'interested', label: 'Interested', hint: 'Asked for a call-back or said they are interested' },
  { stage: 'test', label: 'Test', hint: 'Agreed to the test' },
  { stage: 'loom', label: 'Loom', hint: 'Has the video; calls follow' },
  { stage: 'demo', label: 'Meeting', hint: 'Has a day and time' },
  { stage: 'proposal', label: 'Proposal', hint: 'Has the pilot on the table' },
  { stage: 'won', label: 'Client', hint: 'Signed' },
] as const satisfies readonly { stage: Stage; label: string; hint: string }[]

export type PipeStage = (typeof PIPELINE)[number]['stage']

/** Days after the test message before the Loom is due: time to see whether, when and how the clinic replies. */
export const LOOM_WAIT_DAYS = 2

/** Calling days from the proposal to the call about it. */
export const PROPOSAL_DAYS = 2

/** The pipeline stage of a contact. A promised call-back ("talked") counts as Interested. Cold and closed contacts have none. */
export function pipeStage(c: Contact): PipeStage | null {
  if (c.deleted) return null
  if (c.stage === 'talked' || c.stage === 'interested') return 'interested'
  return PIPELINE.some((p) => p.stage === c.stage) ? (c.stage as PipeStage) : null
}

type Deals = Pick<Settings, 'dealValue' | 'dealValueBy'>

/** The default value of a deal for this kind of contact, from Settings. */
export const defaultDeal = (kind: ListKind | undefined, s: Deals) => s.dealValueBy?.[kind ?? 'clinic'] ?? s.dealValue

/** What the deal is worth, € a month: the clinic's own value, else the default in Settings. */
export const dealValue = (c: Contact, s: Deals) => c.value ?? defaultDeal(c.kind, s)

/** Where a result puts the contact, in the words of the Pipeline screen. */
export function landsIn(c: Contact): string {
  const p = pipeStage(c)
  if (p) return PIPELINE.find((x) => x.stage === p)!.label
  return { attempted: 'Trying to reach', paused: 'Paused', lost: 'Lost', dnc: 'Do not call', invalid: 'Wrong number' }[c.stage as string] ?? STAGE_LABEL[c.stage]
}

/** "2,497 €" */
export const eur = (n: number) => `${Math.round(n).toLocaleString('en-GB')} €`

/** Reads the value field. Empty means "use the default" (undefined); anything else that is not a sum gives null. */
export function parseValue(v: string): number | undefined | null {
  const t = v.trim().replace(/[€\s]/g, '').replace(/[.,](?=\d{3}(\D|$))/g, '')
  if (!t) return undefined
  const n = Number(t.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n) : null
}

/** A Loom link, only http or https. Empty stays empty (undefined); anything else that is not a link gives null. */
export function loomLink(v: string): string | undefined | null {
  if (!v.trim()) return undefined
  return safeUrl(v) ?? null
}

export interface StageTotal {
  contacts: Contact[]
  value: number
}

export interface PipelineSummary {
  stages: Record<PipeStage, StageTotal>
  /** Interested to Proposal. */
  open: { count: number; value: number }
  /** Still in the calling rounds: new, attempted, paused. */
  cold: number
  lost: number
  dnc: number
  invalid: number
}

/** Counts and € totals per stage. Contacts in each stage come in the order of their next step. */
export function summarizePipeline(contacts: Contact[], s: Deals): PipelineSummary {
  const stages = Object.fromEntries(PIPELINE.map((p) => [p.stage, { contacts: [], value: 0 }])) as unknown as Record<PipeStage, StageTotal>
  const out: PipelineSummary = { stages, open: { count: 0, value: 0 }, cold: 0, lost: 0, dnc: 0, invalid: 0 }
  for (const c of contacts) {
    if (c.deleted) continue
    const p = pipeStage(c)
    if (p) {
      stages[p].contacts.push(c)
      stages[p].value += dealValue(c, s)
      if (p !== 'won') {
        out.open.count++
        out.open.value += dealValue(c, s)
      }
    } else if (c.stage === 'lost' || c.stage === 'dnc' || c.stage === 'invalid') out[c.stage]++
    else out.cold++
  }
  const when = (c: Contact) => c.followUpAt ?? c.retryAt ?? '~'
  for (const p of PIPELINE) {
    stages[p.stage].contacts.sort((a, b) =>
      p.stage === 'won' ? (b.wonAt ?? '').localeCompare(a.wonAt ?? '') : when(a).localeCompare(when(b)) || a.company.localeCompare(b.company),
    )
  }
  return out
}

/** When the Loom for this clinic's test is due. */
export const loomDueAt = (c: Contact): Date | null => (c.testSentAt ? startOfDay(addDays(new Date(c.testSentAt), LOOM_WAIT_DAYS)) : null)

/** A test went out, no Loom yet. */
export const waitsForLoom = (c: Contact) => !c.deleted && c.stage === 'test' && !!c.testSentAt && !c.loomAt

/** The test went out long enough ago: time to make and send the Loom. */
export const loomDue = (c: Contact, now = new Date()) => waitsForLoom(c) && loomDueAt(c)! <= now

/** Adds a dated line on top of the notes, like a call note. */
export function withNote(c: Contact, text: string, now = new Date()): Contact {
  const stamp = fmtDate(now, { day: 'numeric', month: 'short' })
  return { ...c, notes: [`${stamp}: ${text}`, c.notes].filter(Boolean).join('\n') }
}

/**
 * The Loom went out. The clinic gets LOOM_CALLS calls, the first on the next calling day in the morning,
 * with the "after the Loom" opener. What they replied and the link are kept with it.
 */
export function markLoomSent(c: Contact, s: Settings, now = new Date(), d: { url?: string; reply?: string } = {}): Contact {
  const next: Contact = {
    ...c,
    stage: 'loom',
    loomAt: now.toISOString(),
    loomCalls: 0,
    loomUrl: d.url ?? c.loomUrl,
    testReply: d.reply ?? c.testReply,
    followUpAt: atCallTime(nextCallDay(now, calOf(s), true), s, 'am').toISOString(),
    followUpNote: undefined,
    retryAt: undefined,
  }
  return withNote(next, 'Loom sent', now)
}

/** Stages a clinic can be moved to with one tap. Test and Meeting come from a call, with consent or a time. */
export type Move = 'interested' | 'loom' | 'proposal' | 'won' | 'lost'

export const MOVE_LABEL: Record<Move, string> = {
  interested: 'Interested',
  loom: 'Loom',
  proposal: 'Proposal',
  won: 'Client',
  lost: 'Lost',
}

/** Moves a clinic to another stage and plans its next step. Pure, so it can be tested. */
export function moveStage(c: Contact, to: Move, s: Settings, now = new Date()): Contact {
  const cal = calOf(s)
  const morning = (d: Date) => atCallTime(d, s, 'am').toISOString()
  switch (to) {
    case 'loom':
      return markLoomSent(c, s, now)
    case 'interested':
      return withNote(
        { ...c, stage: 'interested', followUpAt: c.followUpAt ?? morning(nextCallDay(now, cal, true)), retryAt: undefined },
        'Stage: Interested',
        now,
      )
    case 'proposal':
      return withNote(
        { ...c, stage: 'proposal', followUpAt: morning(addCallDays(now, PROPOSAL_DAYS, cal)), followUpNote: undefined, retryAt: undefined },
        'Stage: Proposal',
        now,
      )
    case 'won':
      return withNote({ ...c, stage: 'won', wonAt: now.toISOString(), followUpAt: undefined, followUpNote: undefined, retryAt: undefined }, 'Became a client', now)
    case 'lost':
      return withNote({ ...c, stage: 'lost', followUpAt: undefined, followUpNote: undefined, retryAt: undefined }, "Didn't sign", now)
  }
}

/** Next call about the proposal, two calling days from now, in the morning. */
export function proposalLater(c: Contact, s: Settings, now = new Date()): Contact {
  return { ...c, followUpAt: atCallTime(addCallDays(now, PROPOSAL_DAYS, calOf(s)), s, 'am').toISOString() }
}

/** The next thing to do for a clinic in the pipeline, in a few words. */
export function nextStep(c: Contact, now = new Date()): string {
  const at = c.followUpAt ? fmtWhen(c.followUpAt, now) : ''
  switch (pipeStage(c)) {
    case 'interested':
      return at ? `Call ${at}` : 'No call planned'
    case 'test':
      if (!c.testSentAt) return 'Send the test message'
      if (c.loomAt) return 'Loom sent'
      return loomDue(c, now) ? 'Make the Loom' : `Loom from ${fmtDate(loomDueAt(c)!, { weekday: 'short', day: 'numeric', month: 'short' })}`
    case 'loom':
      return at ? `Call ${Math.min((c.loomCalls ?? 0) + 1, LOOM_CALLS)} of ${LOOM_CALLS} · ${at}` : 'No call planned'
    case 'demo':
      return at ? `Meeting ${at}` : 'Meeting: no time set'
    case 'proposal':
      return at ? `Follow up ${at}` : 'No call planned'
    case 'won':
      return c.wonAt ? `Client since ${fmtDate(c.wonAt, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Client'
    default:
      return ''
  }
}
