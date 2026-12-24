import { db } from '../db'
import { loadToday } from './actions'
import { dayKey, uid } from './dates'
import { isOpen, sessionOrder, type QueueKind } from './queue'
import type { Contact } from '../types'

/**
 * The calling session, kept on the device. A phone often closes the app while you are on a call;
 * when it opens again, the session goes on from the same contact and asks how the call went.
 */
export interface Saved {
  sessionId: string
  startedAt: string
  day: string
  /** Last time anything happened in it. */
  touchedAt: string
  currentId?: string
  /** Skipped for now: they stay at the end. */
  skipped: string[]
  /** The call you left the app for, until its result is saved. */
  dialed?: { id: string; at: string }
}

const KEY = 'dd-session'
/** After this long away, a new session starts. */
const KEEP_MS = 3 * 3600_000

const read = (): Saved | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    return null
  }
}

const write = (s: Saved | null) => {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode: the session lasts until the app closes */
  }
}

/** The session to go on with: today's, if it is recent. */
export function savedSession(now = new Date()): Saved | null {
  const s = read()
  return s?.sessionId && s.day === dayKey(now) && now.getTime() - new Date(s.touchedAt).getTime() < KEEP_MS ? s : null
}

export function openSession(now = new Date()): Saved {
  const s = savedSession(now) ?? { sessionId: uid(), startedAt: now.toISOString(), day: dayKey(now), touchedAt: now.toISOString(), skipped: [] }
  write(s)
  return s
}

export function patchSession(patch: Partial<Saved>, now = new Date()) {
  const s = savedSession(now)
  if (s) write({ ...s, ...patch, touchedAt: now.toISOString() })
}

export const closeSession = () => write(null)

/** Remembers that you left the app to call this contact. */
export function markDialed(id: string, now = new Date()) {
  openSession(now)
  patchSession({ currentId: id, dialed: { id, at: now.toISOString() } }, now)
}

export interface Item {
  id: string
  kind: QueueKind
}

/** How a contact outside today's queue is shown when you call it from its page. */
const kindOf = (c: Contact): QueueKind => (c.stage === 'loom' ? 'loom' : c.followUpAt ? 'followup' : c.stage === 'new' || c.stage === 'paused' ? 'new' : 'retry')

/** Who to call, in order: the current contact first, then today's queue, then the skipped ones. */
export async function buildOrder(firstId?: string, skipped: string[] = [], now = new Date()): Promise<Item[]> {
  const queue = sessionOrder((await loadToday(now))?.queue ?? [], now).map((q) => ({ id: q.contact.id, kind: q.kind }))
  const late = queue.filter((q) => skipped.includes(q.id) && q.id !== firstId).sort((a, b) => skipped.indexOf(a.id) - skipped.indexOf(b.id))
  const rest = queue.filter((q) => !skipped.includes(q.id) && q.id !== firstId)
  if (!firstId) return [...rest, ...late]
  const c = await db.contacts.get(firstId)
  if (!c || !isOpen(c)) return [...rest, ...late]
  return [queue.find((q) => q.id === firstId) ?? { id: c.id, kind: kindOf(c) }, ...rest, ...late]
}

/**
 * The order after a result: contacts that can't be called any more drop out, and a call promised
 * for about now comes next, so "in an hour" is not missed in a long session.
 */
export async function refreshAhead(order: Item[], idx: number, skipped: string[] = [], now = new Date()): Promise<Item[]> {
  const ahead = order.slice(idx + 1)
  const rows = await db.contacts.bulkGet(ahead.map((x) => x.id))
  const open = ahead.filter((_, i) => rows[i] && isOpen(rows[i]!))
  const due = ((await loadToday(now))?.followUps ?? []).filter((c) => c.followUpAt! <= now.toISOString() && !skipped.includes(c.id)).map((c) => ({ id: c.id, kind: kindOf(c) }))
  const dueIds = new Set(due.map((d) => d.id))
  return [...order.slice(0, idx + 1), ...due, ...open.filter((x) => !dueIds.has(x.id))]
}
