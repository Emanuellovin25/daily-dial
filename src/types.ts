export type Stage =
  | 'new'
  | 'attempted'
  | 'talked'
  | 'interested'
  | 'test'
  | 'loom'
  | 'demo'
  | 'proposal'
  | 'paused'
  | 'won'
  | 'lost'
  | 'dnc'
  | 'invalid'

export type Outcome =
  | 'no_answer'
  | 'busy'
  | 'gatekeeper'
  | 'callback'
  | 'interested'
  | 'test'
  | 'demo'
  | 'not_interested'
  | 'dnc'
  | 'wrong_number'

/** What the clinic agreed to on the phone, for the test as a patient: the test, the video and a call after. */
export interface Consent {
  /** Who agreed */
  who: string
  channel: 'WhatsApp' | 'Email'
  /** Number or address the video goes to */
  to: string
  at: string
}

export interface Base {
  id: string
  updatedAt: string
  deleted?: 0 | 1
}

/** Who a list holds. It decides the call scripts and the default value of a deal. */
export type ListKind = 'clinic' | 'trade' | 'partner'

export const KIND_LABEL: Record<ListKind, string> = {
  clinic: 'Clinics',
  trade: 'Contractors',
  partner: 'Partners',
}

export interface Contact extends Base {
  phone: string
  /** Other numbers of the same business, from the file. */
  phones?: string[]
  /** Missing on contacts from before lists had a type: they count as clinics. */
  kind?: ListKind
  company: string
  person?: string
  email?: string
  website?: string
  area?: string
  address?: string
  rating?: number
  reviews?: number
  hours?: string
  tier?: string
  extras: Record<string, string>
  listIds: string[]
  /** Row position in the file it first came from; used for "file order". */
  rank: number
  stage: Stage
  attempts: number
  /** Unanswered calls in the current round (1–5). A new round starts after a pause. */
  step?: number
  lastCallAt?: string
  lastOutcome?: Outcome
  followUpAt?: string
  followUpNote?: string
  retryAt?: string
  notes?: string
  /** A real detail from their website or ads to open the call with, in Spanish. */
  hook?: string
  source?: string
  createdAt: string
  consent?: Consent
  /** When the test message went out. */
  testSentAt?: string
  /** What the clinic answered to the test message, and when. */
  testReply?: string
  /** Link to the Loom video with what happened (http or https only). */
  loomUrl?: string
  /** When the Loom with the test went out. */
  loomAt?: string
  /** Unanswered calls since the Loom (up to LOOM_CALLS). */
  loomCalls?: number
  /** What the deal is worth, € a month. Empty means the default in Settings. */
  value?: number
  /** When the clinic became a client. */
  wonAt?: string
}

export interface CallList extends Base {
  name: string
  source?: string
  kind?: ListKind
  script?: string
  active: boolean
  createdAt: string
}

export interface Call extends Base {
  contactId: string
  at: string
  outcome: Outcome
  note?: string
  sessionId?: string
  /** Which call of the round this was (1 = first call), for contacts not reached yet. */
  step?: number
  /** Spoke to the person who decides. */
  dm?: boolean
  /** Why they said no. */
  reason?: string
}

export interface Plan extends Base {
  /** id is the local date key, YYYY-MM-DD */
  contactIds: string[]
  listFilter: string[] | null
  /** Limits changed for this day only. */
  total?: number
  fresh?: number
  /** Tries that did not fit today and wait for the next calling day. */
  over?: number
  /** Calls planned on a day that is not a calling day. */
  anyway?: boolean
}

export interface SessionSlot {
  id: string
  /** 0 = Sunday … 6 = Saturday */
  days: number[]
  start: string
  minutes: number
}

export type NewOrder = 'file' | 'best' | 'random'

export interface Settings extends Base {
  /** Calls per day, follow-ups and tries included. */
  dailyTarget: number
  /** New contacts per day, within dailyTarget. */
  dailyNew: number
  /** Unanswered calls in a round before the pause. */
  maxAttempts: number
  /** Days a contact rests after a round with no answer. */
  pauseDays: number
  /** Days with no calls (YYYY-MM-DD), on top of the days without a calling session. */
  holidays: string[]
  newOrder: NewOrder
  slots: SessionSlot[]
  countryCode: string
  opener?: string
  /** Your name and company, as said in the scripts. */
  me?: string
  company?: string
  /** Your own wording of the call scripts, by step. A missing one means the built-in text. */
  scripts: Partial<Record<ScriptKey, string>>
  /** The same for contractors and partners. */
  scriptsBy?: Partial<Record<ListKind, Partial<Record<ScriptKey, string>>>>
  /** Company name said to contractors or partners, when it is not the usual one. */
  companyBy?: Partial<Record<ListKind, string>>
  /** Quick notes added with one tap. */
  chips: string[]
  /** On a computer, copy the next number to the clipboard after each call. */
  autoCopy: boolean
  /** What a new client is worth, € a month, unless the clinic has its own value. */
  dealValue: number
  /** The same for contractors or partners, when it is not the usual one. */
  dealValueBy?: Partial<Record<ListKind, number>>
  /** Settings format version, for one-time upgrades. */
  v?: number
}

export interface CallSession extends Base {
  startedAt: string
  endedAt?: string
  calls: number
}

export type ScriptKey = 'first' | 'boss' | 'again' | 'promised' | 'afterLoom' | 'email' | 'test'

export type Kind = 'contacts' | 'lists' | 'calls' | 'plans' | 'settings' | 'sessions'

export const CLOSED_STAGES: Stage[] = ['won', 'lost', 'dnc', 'invalid']

export const STAGE_LABEL: Record<Stage, string> = {
  new: 'New',
  attempted: 'Attempted',
  talked: 'Talked',
  interested: 'Interested',
  test: 'Test',
  loom: 'Loom',
  demo: 'Meeting',
  proposal: 'Proposal',
  paused: 'Paused',
  won: 'Client',
  lost: 'Lost',
  dnc: 'Do not call',
  invalid: 'Wrong number',
}

export const OUTCOME_LABEL: Record<Outcome, string> = {
  no_answer: 'No answer',
  busy: 'Busy',
  gatekeeper: 'Reception only',
  callback: 'Call back',
  interested: 'Interested',
  test: 'Accepts the test',
  demo: 'Meeting set',
  not_interested: 'Not interested',
  dnc: 'Refused',
  wrong_number: 'Wrong number',
}

/** The results offered after a call, in keyboard order (Alt+1 to Alt+7). The others stay for older calls. */
export const OUTCOMES: Outcome[] = ['no_answer', 'gatekeeper', 'callback', 'test', 'demo', 'dnc', 'wrong_number']

/** Reasons for a no, kept with the call for the stats. */
export const REASONS = ['Has a receptionist for this', 'Already has an agency', 'Too expensive', 'Not interested', 'No time', 'Something else']

/** Outcomes where someone picked up. */
export const CONNECTED: Outcome[] = ['gatekeeper', 'callback', 'interested', 'test', 'demo', 'not_interested', 'dnc']

/** Calls a clinic gets after the Loom. After the last unanswered one it rests like a round with no answer. */
export const LOOM_CALLS = 3

/** Outcomes that need a follow-up date. */
export const NEEDS_DATE: Outcome[] = ['callback', 'interested', 'demo']
