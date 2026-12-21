import Dexie, { type Table } from 'dexie'
import type { Call, CallList, CallSession, Contact, Kind, Plan, Settings } from './types'
import { iso, uid } from './lib/dates'
import { DEFAULT_CHIPS } from './lib/scripts'

export interface OutboxRow {
  key: string
  kind: Kind
  id: string
  updatedAt: string
}

class DialDB extends Dexie {
  contacts!: Table<Contact, string>
  lists!: Table<CallList, string>
  calls!: Table<Call, string>
  plans!: Table<Plan, string>
  settings!: Table<Settings, string>
  sessions!: Table<CallSession, string>
  outbox!: Table<OutboxRow, string>
  meta!: Table<{ key: string; value: unknown }, string>

  constructor() {
    super('daily-dial')
    this.version(1).stores({
      contacts: 'id, phone, *listIds, stage, followUpAt, retryAt',
      lists: 'id',
      calls: 'id, contactId, at',
      plans: 'id',
      settings: 'id',
      sessions: 'id, startedAt',
      outbox: 'key',
      meta: 'key',
    })
  }
}

export const db = new DialDB()

/** Spain's national holidays. Regional and local ones can be added in Settings. */
export const SPAIN_HOLIDAYS = [
  '2026-12-25',
  '2027-01-01', '2027-01-06', '2027-03-26', '2027-05-01', '2027-08-15', '2027-10-12', '2027-11-01', '2027-12-06', '2027-12-08', '2027-12-25',
  '2028-01-01', '2028-01-06', '2028-04-14', '2028-05-01', '2028-08-15', '2028-10-12', '2028-11-01', '2028-12-06', '2028-12-08', '2028-12-25',
]

export const SETTINGS_VERSION = 2

export const DEFAULT_SETTINGS: Settings = {
  id: 'settings',
  updatedAt: '1970-01-01T00:00:00.000Z',
  dailyTarget: 100,
  dailyNew: 25,
  maxAttempts: 5,
  pauseDays: 90,
  holidays: SPAIN_HOLIDAYS,
  newOrder: 'file',
  countryCode: '34',
  // Monday is for preparing lists; calls run Tuesday to Friday, morning and afternoon.
  slots: [
    { id: 'morning', days: [2, 3, 4, 5], start: '10:00', minutes: 180 },
    { id: 'afternoon', days: [2, 3, 4, 5], start: '16:30', minutes: 120 },
  ],
  opener: '',
  me: '',
  company: '',
  scripts: {},
  chips: DEFAULT_CHIPS,
  autoCopy: true,
  dealValue: 2497,
  v: SETTINGS_VERSION,
}

export async function getSettings(): Promise<Settings> {
  const s = await db.settings.get('settings')
  return { ...DEFAULT_SETTINGS, ...s }
}

let settingsQueue: Promise<unknown> = Promise.resolve()
/**
 * Changes some settings. Changes run one after another, each on the latest stored settings,
 * so two quick edits (name, then company) can't overwrite each other.
 */
export function updateSettings(patch: Partial<Settings>): Promise<void> {
  const run = settingsQueue.then(async () => {
    const cur = await getSettings()
    await saveOne('settings', { ...cur, ...patch })
  })
  settingsQueue = run.catch(() => {})
  return run
}

const contactQueues = new Map<string, Promise<unknown>>()
/**
 * Changes one contact, starting from the stored row, one change at a time per contact,
 * so a field saved on blur and a button tapped right after can't overwrite each other.
 * The change returns the new row, or null to leave it as it is. Resolves to the saved row.
 */
export function updateContact(id: string, change: (c: Contact) => Contact | null): Promise<Contact | null> {
  const run = (contactQueues.get(id) ?? Promise.resolve()).then(async () => {
    const cur = await db.contacts.get(id)
    if (!cur || cur.deleted) return null
    const next = change(cur)
    if (!next) return null
    await saveOne('contacts', next)
    return next
  })
  const tail = run.catch(() => {})
  contactQueues.set(id, tail)
  tail.then(() => contactQueues.get(id) === tail && contactQueues.delete(id))
  return run
}

type Row = { id: string; updatedAt: string; deleted?: 0 | 1 }

let changeListener: (() => void) | null = null
export const onLocalChange = (fn: () => void) => (changeListener = fn)

/** Every local write goes through here so it is stamped and queued for sync. */
export async function save<T extends Row>(kind: Kind, rows: T[]): Promise<void> {
  if (!rows.length) return
  const now = iso()
  for (const r of rows) r.updatedAt = now
  const table = db.table(kind)
  await db.transaction('rw', table, db.outbox, async () => {
    await table.bulkPut(rows)
    await db.outbox.bulkPut(rows.map((r) => ({ key: `${kind}:${r.id}`, kind, id: r.id, updatedAt: now })))
  })
  changeListener?.()
}

export const saveOne = <T extends Row>(kind: Kind, row: T) => save(kind, [row])

export { uid }
