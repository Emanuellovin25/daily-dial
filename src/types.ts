export type Stage =
  | 'new'
  | 'attempted'
  | 'talked'
  | 'interested'
  | 'demo'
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
  | 'demo'
  | 'not_interested'
  | 'dnc'
  | 'wrong_number'

export interface Base {
  id: string
  updatedAt: string
  deleted?: 0 | 1
}

export interface Contact extends Base {
  phone: string
  company: string
  person?: string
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
  lastCallAt?: string
  lastOutcome?: Outcome
  followUpAt?: string
  followUpNote?: string
  retryAt?: string
  notes?: string
  source?: string
  createdAt: string
}

export interface CallList extends Base {
  name: string
  source?: string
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
}

export interface Plan extends Base {
  /** id is the local date key, YYYY-MM-DD */
  contactIds: string[]
  listFilter: string[] | null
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
  dailyTarget: number
  maxAttempts: number
  retryGapDays: number
  newOrder: NewOrder
  slots: SessionSlot[]
  countryCode: string
  opener?: string
}

export interface CallSession extends Base {
  startedAt: string
  endedAt?: string
  calls: number
}

export type Kind = 'contacts' | 'lists' | 'calls' | 'plans' | 'settings' | 'sessions'

export const CLOSED_STAGES: Stage[] = ['won', 'lost', 'dnc', 'invalid']

export const STAGE_LABEL: Record<Stage, string> = {
  new: 'New',
  attempted: 'Attempted',
  talked: 'Talked',
  interested: 'Interested',
  demo: 'Demo',
  won: 'Client',
  lost: 'Lost',
  dnc: 'Do not call',
  invalid: 'Wrong number',
}

export const OUTCOME_LABEL: Record<Outcome, string> = {
  no_answer: 'No answer',
  busy: 'Busy',
  gatekeeper: 'Gatekeeper',
  callback: 'Call back',
  interested: 'Interested',
  demo: 'Wants demo',
  not_interested: 'Not interested',
  dnc: 'Do not call',
  wrong_number: 'Wrong number',
}

/** Outcomes where someone picked up. */
export const CONNECTED: Outcome[] = ['gatekeeper', 'callback', 'interested', 'demo', 'not_interested', 'dnc']

/** Outcomes that need a follow-up date. */
export const NEEDS_DATE: Outcome[] = ['gatekeeper', 'callback', 'interested', 'demo']
