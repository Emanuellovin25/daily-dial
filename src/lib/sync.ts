import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { db, onLocalChange } from '../db'
import { upgradeRows } from './migrate'
import type { Kind } from '../types'

/**
 * Optional sync between devices through Supabase.
 * Every record is stored as JSON in one table, protected by row-level security
 * (see supabase/schema.sql). Last write wins, by the record's updatedAt.
 */

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const syncConfigured = !!(URL_ && KEY)

export const supabase: SupabaseClient | null = syncConfigured
  ? createClient(URL_!, KEY!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null

export type SyncState = { status: 'off' | 'signed-out' | 'idle' | 'syncing' | 'error'; error?: string; lastAt?: string; pending?: number }

let state: SyncState = { status: syncConfigured ? 'signed-out' : 'off' }
const listeners = new Set<(s: SyncState) => void>()
const emit = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l(state))
}
export const getSyncState = () => state
export function subscribeSync(fn: (s: SyncState) => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const PAGE = 1000
const PUSH_BATCH = 500

async function userId() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.user.id ?? null
}

async function push(uid: string) {
  const pending = await db.outbox.toArray()
  emit({ pending: pending.length })
  const byKind = new Map<Kind, typeof pending>()
  for (const p of pending) byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), p])
  for (const [kind, items] of byKind) {
    for (let i = 0; i < items.length; i += PUSH_BATCH) {
      const slice = items.slice(i, i + PUSH_BATCH)
      const rows = await db.table(kind).bulkGet(slice.map((s) => s.id))
      const payload = rows
        .map((r, j) => (r ? { user_id: uid, kind, id: slice[j].id, data: r, updated_at: r.updatedAt, deleted: !!r.deleted } : null))
        .filter((x): x is NonNullable<typeof x> => x !== null)
      if (payload.length) {
        const { error } = await supabase!.from('records').upsert(payload, { onConflict: 'user_id,kind,id' })
        if (error) throw error
      }
      // Only clear entries that did not change while we were pushing.
      await db.transaction('rw', db.outbox, async () => {
        for (const s of slice) {
          const cur = await db.outbox.get(s.key)
          if (cur && cur.updatedAt === s.updatedAt) await db.outbox.delete(s.key)
        }
      })
      emit({ pending: Math.max(0, pending.length - i - slice.length) })
    }
  }
}

export interface RemoteRow {
  kind: string
  id: string
  data: unknown
  updated_at: string
}

/**
 * Stores the rows that are newer than this device's own. A row changed here later than there stays,
 * and is pushed next; a row that lost to a newer one leaves the outbox, so an old copy that waited
 * offline can't overwrite a call saved on the other device.
 */
export async function applyRemote(rows: RemoteRow[]) {
  const byKind = new Map<Kind, RemoteRow[]>()
  for (const r of rows) byKind.set(r.kind as Kind, [...(byKind.get(r.kind as Kind) ?? []), r])
  for (const [kind, all] of byKind) {
    const local = await db.table(kind).bulkGet(all.map((r) => r.id))
    const newer = all.filter((r, i) => !local[i] || String(r.updated_at) > String(local[i].updatedAt))
    if (!newer.length) continue
    // Remote rows are written straight to the tables, not through save(), so they are not pushed back.
    await db.table(kind).bulkPut(await upgradeRows(kind, newer.map((r) => r.data as Record<string, unknown>)))
    await db.outbox.bulkDelete(newer.map((r) => `${kind}:${r.id}`))
  }
}

async function pull() {
  let cursor = Number((await db.meta.get('pullSeq'))?.value ?? 0)
  for (;;) {
    const { data, error } = await supabase!
      .from('records')
      .select('kind,id,data,updated_at,seq')
      .gt('seq', cursor)
      .order('seq', { ascending: true })
      .limit(PAGE)
    if (error) throw error
    if (!data?.length) break
    await applyRemote(data as RemoteRow[])
    cursor = Number(data[data.length - 1].seq)
    await db.meta.put({ key: 'pullSeq', value: cursor })
    if (data.length < PAGE) break
  }
}

let running: Promise<void> | null = null
let again = false

export function syncNow(): Promise<void> {
  if (!supabase) return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      const uid = await userId()
      if (!uid) {
        emit({ status: 'signed-out' })
        return
      }
      if (!navigator.onLine) return
      emit({ status: 'syncing', error: undefined })
      // First what the other device did, then this one's changes on top.
      await pull()
      await push(uid)
      emit({ status: 'idle', lastAt: new Date().toISOString(), pending: await db.outbox.count() })
    } catch (e) {
      emit({ status: 'error', error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e) })
    } finally {
      running = null
      if (again) {
        again = false
        setTimeout(syncNow, 500)
      }
    }
  })()
  return running
}

let timer: ReturnType<typeof setTimeout> | undefined
function scheduleSync(ms = 3000) {
  clearTimeout(timer)
  timer = setTimeout(syncNow, ms)
}

export function startSync() {
  if (!supabase) return
  onLocalChange(() => scheduleSync())
  supabase.auth.onAuthStateChange((_e, session) => {
    if (session) scheduleSync(200)
    else emit({ status: 'signed-out' })
  })
  window.addEventListener('online', () => scheduleSync(500))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync(300)
  })
  setInterval(() => {
    if (document.visibilityState === 'visible') syncNow()
  }, 60_000)
  scheduleSync(300)
}

export async function sendCode(email: string) {
  const { error } = await supabase!.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })
  if (error) throw error
}

export async function verifyCode(email: string, token: string) {
  const { error } = await supabase!.auth.verifyOtp({ email, token, type: 'email' })
  if (error) throw error
}

export async function signOut() {
  await supabase?.auth.signOut()
}

export async function currentEmail() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.user.email ?? null
}
