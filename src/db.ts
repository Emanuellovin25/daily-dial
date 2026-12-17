import Dexie, { type Table } from 'dexie'
import type { Call, CallList, CallSession, Contact, Kind, Plan, Settings } from './types'
import { iso, uid } from './lib/dates'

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

export const DEFAULT_SETTINGS: Settings = {
  id: 'settings',
  updatedAt: '1970-01-01T00:00:00.000Z',
  dailyTarget: 30,
  maxAttempts: 4,
  retryGapDays: 2,
  newOrder: 'file',
  countryCode: '34',
  slots: [{ id: 'default', days: [1, 2, 3, 4, 5], start: '10:00', minutes: 60 }],
  opener: '',
}

export async function getSettings(): Promise<Settings> {
  const s = await db.settings.get('settings')
  return { ...DEFAULT_SETTINGS, ...s }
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
