import { DEFAULT_SETTINGS, SETTINGS_VERSION, db, getSettings } from '../db'
import type { Contact, SessionSlot, Settings } from '../types'
import { pauseEnd } from './queue'

/**
 * One-time upgrades of data saved by older versions. Each one is a pure function with the
 * same result on every device, so upgraded rows are written locally and not synced:
 * every device upgrades its own copy, including rows it later pulls from sync.
 */

const OLD_SLOT = { days: [1, 2, 3, 4, 5], start: '10:00', minutes: 60 }
const sameSlot = (a: SessionSlot, b: typeof OLD_SLOT) =>
  a.start === b.start && a.minutes === b.minutes && [...a.days].sort().join() === b.days.join()

/** Brings older settings up to date. Old default values become the new defaults; values the user picked stay. */
export function upgradeSettings(s: Settings): Settings | null {
  if ((s.v ?? 1) >= SETTINGS_VERSION) return null
  const out = { ...DEFAULT_SETTINGS, ...s, v: SETTINGS_VERSION } as Settings & { retryGapDays?: number }
  if (s.dailyTarget === 30) out.dailyTarget = DEFAULT_SETTINGS.dailyTarget
  if (s.maxAttempts === 4) out.maxAttempts = DEFAULT_SETTINGS.maxAttempts
  if (s.slots?.length === 1 && sameSlot(s.slots[0], OLD_SLOT)) out.slots = DEFAULT_SETTINGS.slots
  delete out.retryGapDays
  return out
}

/** Gives contacts from before rounds existed their place in a round. */
export function upgradeContact(c: Contact, s: Settings): Contact | null {
  if (c.step !== undefined) return null
  const out: Contact = { ...c, step: c.attempts ?? 0 }
  // The old version closed a contact after its last unanswered try. Now it rests and comes back.
  if (!c.deleted && c.stage === 'lost' && (c.lastOutcome === 'no_answer' || c.lastOutcome === 'busy') && c.lastCallAt) {
    out.stage = 'paused'
    out.retryAt = pauseEnd(new Date(c.lastCallAt), s).toISOString()
  }
  return out
}

/** Applies the upgrades to rows about to be stored locally (used for rows pulled from sync). */
export async function upgradeRows(kind: string, rows: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
  if (kind === 'settings') return rows.map((r) => (upgradeSettings(r as unknown as Settings) ?? r) as Record<string, unknown>)
  if (kind !== 'contacts') return rows
  const s = await getSettings()
  return rows.map((r) => (upgradeContact(r as unknown as Contact, s) ?? r) as Record<string, unknown>)
}

/** Upgrades everything stored on this device. Returns how many contacts changed. */
export async function upgradeLocal(): Promise<number> {
  const stored = await db.settings.get('settings')
  const up = stored && upgradeSettings(stored)
  if (up) await db.settings.put(up)
  const s = await getSettings()
  const old = await db.contacts.filter((c) => c.step === undefined).toArray()
  const changed = old.map((c) => upgradeContact(c, s)).filter((c): c is Contact => !!c)
  for (let i = 0; i < changed.length; i += 2000) await db.contacts.bulkPut(changed.slice(i, i + 2000))
  return changed.length
}

let running: Promise<unknown> | undefined
/** Resolves once this device's data is upgraded. Safe to call many times. */
export const ready = () => (running ??= upgradeLocal().catch((e) => console.error('Data upgrade failed', e)))
