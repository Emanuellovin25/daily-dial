import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, updateSettings } from '../src/db'
import { ensurePlan, importRows, logCall } from '../src/lib/actions'
import { zoned } from '../src/lib/dates'
import { buildOrder, closeSession, markDialed, openSession, patchSession, refreshAhead, savedSession } from '../src/lib/session'

const store = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } })

beforeEach(async () => {
  store.clear()
  await Promise.all(db.tables.map((t) => t.clear()))
  // Every day is a calling day, so the test doesn't depend on when it runs.
  await updateSettings({ holidays: [], slots: [{ id: 's', days: [0, 1, 2, 3, 4, 5, 6], start: '10:00', minutes: 60 }] })
  await importRows('L', 'l.xlsx', [1, 2, 3, 4].map((i) => ({ phone: `+3491111111${i}`, company: `C${i}`, extras: {} })), 'trade')
  await ensurePlan()
})
const names = async (ids: { id: string }[]) => (await db.contacts.bulkGet(ids.map((x) => x.id))).map((c) => c!.company)
const get = async (company: string) => (await db.contacts.filter((c) => c.company === company).first())!

describe('order of a session', () => {
  it('starts with the contact whose call was tapped, and keeps the skipped ones last', async () => {
    expect(await names(await buildOrder())).toEqual(['C1', 'C2', 'C3', 'C4'])
    expect(await names(await buildOrder((await get('C3')).id, [(await get('C1')).id]))).toEqual(['C3', 'C2', 'C4', 'C1'])
  })
  it('leaves out someone who refused, even when their call was the last one tapped', async () => {
    const c = await get('C1')
    await logCall(c, 'dnc')
    expect(await names(await buildOrder(c.id))).toEqual(['C2', 'C3', 'C4'])
  })
  it('a call-back that came due goes next; blocked contacts drop out', async () => {
    const order = await buildOrder()
    await logCall(await get('C3'), 'dnc')
    await db.contacts.update((await get('C4')).id, { stage: 'talked', followUpAt: new Date(Date.now() - 1000).toISOString() })
    expect(await names(await refreshAhead(order, 0))).toEqual(['C1', 'C4', 'C2'])
    expect(await names(await refreshAhead(order, 0, [(await get('C4')).id]))).toEqual(['C1', 'C2', 'C4'])
  })
})

describe('a session the phone closed', () => {
  const at = zoned(2026, 12, 22, 11)
  const plus = (min: number) => new Date(at.getTime() + min * 60_000)
  it('goes on from the call that was left', () => {
    const s = openSession(at)
    markDialed('c1', plus(1))
    const back = savedSession(plus(20))!
    expect([back.sessionId, back.currentId, back.dialed?.id]).toEqual([s.sessionId, 'c1', 'c1'])
    patchSession({ dialed: undefined }, plus(21))
    expect(savedSession(plus(22))!.dialed).toBeUndefined()
  })
  it('ends after three hours away, the next day, or when closed', () => {
    openSession(at)
    expect(savedSession(plus(181))).toBeNull()
    openSession(zoned(2026, 12, 22, 23, 30))
    expect(savedSession(zoned(2026, 12, 23, 0, 30))).toBeNull()
    openSession(at)
    closeSession()
    expect(savedSession(at)).toBeNull()
  })
})
