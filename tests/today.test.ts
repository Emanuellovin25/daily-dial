import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '../src/db'
import { ensurePlan, loadToday, type TodayData } from '../src/lib/actions'
import { zoned } from '../src/lib/dates'
import { sessionOrder } from '../src/lib/queue'
import type { Contact } from '../src/types'

// Tuesday 12 January 2027, 09:50 in Spain, in an IndexedDB that lives only in memory.
const NOW = zoned(2027, 1, 12, 9, 50)
let n = 0
const contact = (over: Partial<Contact>): Contact => ({
  id: `d${n++}`,
  updatedAt: '',
  createdAt: '',
  phone: `+3460055520${n}`,
  company: `Clínica Prueba ${n}`,
  extras: {},
  listIds: ['L1'],
  rank: n,
  stage: 'new',
  attempts: 0,
  step: 0,
  ...over,
})

const afterLoom = contact({ stage: 'loom', loomAt: zoned(2027, 1, 8, 11).toISOString(), loomCalls: 0, followUpAt: zoned(2027, 1, 12, 10).toISOString() })
const promised = contact({ stage: 'talked', followUpAt: zoned(2027, 1, 12, 9, 30).toISOString() })
const loomNow = contact({ stage: 'test', testSentAt: zoned(2027, 1, 10, 21).toISOString() })
const loomLater = contact({ stage: 'test', testSentAt: zoned(2027, 1, 11, 21).toISOString() })
const toSend = contact({ stage: 'test', consent: { who: 'Recepción', channel: 'WhatsApp', to: '+34600555299', at: zoned(2027, 1, 11, 12).toISOString() } })
const meetingLater = contact({ stage: 'demo', followUpAt: zoned(2027, 1, 14, 16).toISOString() })

let data: TodayData
beforeAll(async () => {
  await db.lists.put({ id: 'L1', updatedAt: '', name: 'Prueba', active: true, createdAt: '' })
  await db.contacts.bulkPut([afterLoom, promised, loomNow, loomLater, toSend, meetingLater, contact({}), contact({})])
  await ensurePlan(NOW)
  data = (await loadToday(NOW))!
})

describe("today's list", () => {
  it('puts the calls after the Loom in the queue, as their own kind', () => {
    const kinds = Object.fromEntries(data.queue.map((q) => [q.contact.id, q.kind]))
    expect(kinds[afterLoom.id]).toBe('loom')
    expect(kinds[promised.id]).toBe('followup')
    expect(kinds[meetingLater.id]).toBeUndefined()
    expect(data.queue.filter((q) => q.kind === 'new')).toHaveLength(2)
  })

  it('starts the session with the calls due now, the promised one first', () => {
    const order = sessionOrder(data.queue, NOW).map((q) => q.contact.id)
    expect(order.slice(0, 2)).toEqual([promised.id, afterLoom.id])
  })

  it('lists the tests to send and the Looms that are due', () => {
    expect(data.tests.map((c) => c.id)).toEqual([toSend.id])
    expect(data.looms.map((c) => c.id)).toEqual([loomNow.id])
    expect(data.loomsLater.map((c) => c.id)).toEqual([loomLater.id])
  })
})
