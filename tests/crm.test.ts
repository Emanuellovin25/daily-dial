import { afterAll, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SPAIN_HOLIDAYS } from '../src/db'
import { addCallDays, calOf, isCallDay, nextCallDay } from '../src/lib/calendar'
import { addDays, atTime, dayKey, fromLocalInput, half, hhmm, startOfDay, weekday, zoned } from '../src/lib/dates'
import { sessionsIcs } from '../src/lib/ics'
import { upgradeContact, upgradeSettings } from '../src/lib/migrate'
import {
  applyOutcome,
  dueBack,
  dueFollowUps,
  dueRetries,
  fitNote,
  limitsFor,
  nextCallNo,
  selectPlan,
  sessionOrder,
} from '../src/lib/queue'
import type { Contact, Settings } from '../src/types'

const S: Settings = { ...DEFAULT_SETTINGS }
const cal = calOf(S)

let n = 0
const contact = (over: Partial<Contact> = {}): Contact => ({
  id: `c${n++}`,
  updatedAt: '',
  createdAt: '',
  phone: '+34600000000',
  company: 'Clínica Demo',
  extras: {},
  listIds: ['L1'],
  rank: n,
  stage: 'new',
  attempts: 0,
  step: 0,
  ...over,
})

describe("Spain's time on any device", () => {
  const original = process.env.TZ
  afterAll(() => {
    process.env.TZ = original
  })
  const zones: [string, number][] = [
    ['Europe/Bucharest', -120],
    ['America/New_York', 300],
    ['Asia/Tokyo', -540],
    ['UTC', 0],
  ]
  it.each(zones)('%s', (tz, offset) => {
    process.env.TZ = tz
    expect(new Date(Date.UTC(2026, 11, 22)).getTimezoneOffset()).toBe(offset) // the device zone really changed
    const t = zoned(2026, 12, 22, 10)
    expect(t.toISOString()).toBe('2026-12-22T09:00:00.000Z')
    expect(hhmm(t)).toBe('10:00')
    expect(weekday(t)).toBe(2)
    expect(dayKey(new Date('2026-12-21T23:30:00Z'))).toBe('2026-12-22') // 00:30 in Madrid
    expect(startOfDay(t).toISOString()).toBe('2026-12-21T23:00:00.000Z')
    expect(fromLocalInput('2026-12-22T16:30').toISOString()).toBe('2026-12-22T15:30:00.000Z')
    expect(zoned(2027, 7, 1, 10).toISOString()).toBe('2027-07-01T08:00:00.000Z') // summer time
    expect(addDays(zoned(2027, 3, 27, 10), 1).toISOString()).toBe('2027-03-28T08:00:00.000Z') // clocks change overnight
    expect(half(zoned(2026, 12, 22, 14, 59))).toBe('am')
    expect(half(zoned(2026, 12, 22, 15))).toBe('pm')
  })
})

describe('calling days', () => {
  it('are Tuesday to Friday by default', () => {
    expect([21, 22, 23, 24].map((d) => isCallDay(zoned(2026, 12, d, 12), cal))).toEqual([false, true, true, true])
  })
  it('skip holidays', () => {
    expect(isCallDay(zoned(2026, 12, 25, 12), cal)).toBe(false)
    expect(dayKey(addCallDays(zoned(2026, 12, 24, 10), 1, cal))).toBe('2026-12-29')
    expect(dayKey(addCallDays(zoned(2027, 3, 25, 10), 1, cal))).toBe('2027-03-30') // Good Friday
    expect(dayKey(nextCallDay(zoned(2027, 1, 1, 10), cal))).toBe('2027-01-05')
  })
  it('come from the calling sessions', () => {
    const monToFri = calOf({ slots: [{ id: 'x', days: [1, 2, 3, 4, 5], start: '10:00', minutes: 60 }], holidays: [] })
    expect(isCallDay(zoned(2026, 12, 21, 12), monToFri)).toBe(true)
    expect(calOf({ slots: [], holidays: [] }).days).toEqual([1, 2, 3, 4, 5])
  })
})

describe('the round of 5 calls', () => {
  it('spaces calls 1, 2, 2, 2 calling days apart, morning and afternoon in turn, then pauses 90 days', () => {
    let c = contact()
    let now = zoned(2027, 1, 12, 11) // Tuesday
    const log: string[] = []
    for (let i = 0; i < 5; i++) {
      log.push(`${dayKey(now)} ${half(now)}`)
      c = applyOutcome(c, 'no_answer', S, { now })
      if (c.stage === 'paused') break
      now = new Date(c.retryAt!)
      now = half(now) === 'am' ? atTime(now, '11:00') : atTime(now, '17:00')
    }
    expect(log).toEqual(['2027-01-12 am', '2027-01-13 pm', '2027-01-15 am', '2027-01-20 pm', '2027-01-22 am'])
    expect(c.stage).toBe('paused')
    expect(c.step).toBe(5)
    expect(c.retryAt).toBe(zoned(2027, 4, 22, 10).toISOString())
    expect(nextCallNo(c)).toBe(1)
  })
  it('starts a new round when a paused contact is called again', () => {
    const back = applyOutcome(contact({ stage: 'paused', step: 5, attempts: 5 }), 'no_answer', S, { now: zoned(2027, 4, 22, 10) })
    expect([back.stage, back.step, back.attempts]).toEqual(['attempted', 1, 6])
  })
  it('counts older records by their attempts', () => {
    expect(nextCallNo(contact({ stage: 'attempted', attempts: 3, step: undefined }))).toBe(4)
  })
  it('gives 25, 50, 50, 75, 75, 100, 100, 100 calls on the first 8 calling days', () => {
    let all = Array.from({ length: 400 }, (_, i) => contact({ rank: i }))
    let day = zoned(2027, 1, 12, 9)
    const loads: number[] = []
    for (let i = 0; i < 8; i++) {
      const followUps = dueFollowUps(all, day)
      const r = selectPlan({
        followUpsDue: followUps.length,
        retries: dueRetries(all, day),
        back: dueBack(all, day),
        fresh: all,
        limits: limitsFor(S),
        order: 'file',
        listFilter: null,
        date: day,
      })
      loads.push(followUps.length + r.ids.length)
      const byId = new Map(all.map((c) => [c.id, c]))
      for (const id of r.ids) {
        const c = byId.get(id)!
        const at = atTime(day, c.retryAt && half(new Date(c.retryAt)) === 'pm' ? '17:00' : '11:00')
        byId.set(id, applyOutcome(c, 'no_answer', S, { now: at }))
      }
      all = [...byId.values()]
      day = atTime(addCallDays(day, 1, cal), '09:00')
    }
    expect(loads).toEqual([25, 50, 50, 75, 75, 100, 100, 100])
  })
})

describe('daily limits', () => {
  const base = { order: 'file' as const, listFilter: null, date: zoned(2027, 1, 12, 9) }
  it('cut tries that do not fit and count them', () => {
    const retries = Array.from({ length: 90 }, () => contact({ stage: 'attempted' }))
    const fresh = Array.from({ length: 50 }, () => contact())
    const r = selectPlan({ ...base, followUpsDue: 30, retries, fresh, limits: { total: 100, fresh: 25 } })
    expect(r.ids.length).toBe(70)
    expect(r.over).toBe(20)
  })
  it('count calls already made today', () => {
    const fresh = Array.from({ length: 50 }, () => contact())
    expect(selectPlan({ ...base, followUpsDue: 0, retries: [], fresh, limits: { total: 100, fresh: 25 }, calledToday: 40, freshCalledToday: 20 }).ids.length).toBe(5)
    expect(selectPlan({ ...base, followUpsDue: 0, retries: [], fresh, limits: { total: 45, fresh: 25 }, calledToday: 40 }).ids.length).toBe(5)
  })
  it('bring paused contacts back before new ones, within the new limit', () => {
    const back = contact({ stage: 'paused', retryAt: zoned(2027, 1, 12, 10).toISOString() })
    const fresh = [contact(), contact()]
    const r = selectPlan({ ...base, followUpsDue: 0, retries: [], back: [back], fresh, limits: { total: 100, fresh: 2 } })
    expect(r.ids).toEqual([back.id, fresh[0].id])
    expect(dueBack([back], base.date)).toEqual([back])
    expect(dueRetries([back], base.date)).toEqual([])
  })
  it("use the day's own change over the settings", () => {
    expect(limitsFor(S)).toEqual({ total: 100, fresh: 25 })
    expect(limitsFor(S, { total: 60 })).toEqual({ total: 60, fresh: 25 })
  })
  it('warn when the numbers do not fit together', () => {
    expect(fitNote(100, 25, 5)).toBeNull()
    expect(fitNote(100, 30, 5)).toContain('about 20 new fit a day')
    expect(fitNote(10, 25, 5)).toContain("don't fit")
  })
})

describe('session order', () => {
  it('puts tries for this half of the day before new contacts, the others after', () => {
    const now = zoned(2027, 1, 12, 10)
    const due = contact({ stage: 'talked', followUpAt: zoned(2027, 1, 12, 9).toISOString() })
    const am = contact({ stage: 'attempted', retryAt: zoned(2027, 1, 12, 10).toISOString() })
    const pm = contact({ stage: 'attempted', retryAt: zoned(2027, 1, 12, 16, 30).toISOString() })
    const fresh = contact()
    const order = sessionOrder(
      [
        { contact: pm, kind: 'retry' },
        { contact: fresh, kind: 'new' },
        { contact: am, kind: 'retry' },
        { contact: due, kind: 'followup' },
      ],
      now,
    )
    expect(order.map((o) => o.contact.id)).toEqual([due.id, am.id, fresh.id, pm.id])
  })
})

describe('upgrading older data', () => {
  const OLD = { id: 'settings', updatedAt: 'x', dailyTarget: 30, maxAttempts: 4, retryGapDays: 2, newOrder: 'file', countryCode: '34', slots: [{ id: 'default', days: [1, 2, 3, 4, 5], start: '10:00', minutes: 60 }] }
  it('moves old default settings to the new ones', () => {
    const up = upgradeSettings(OLD as unknown as Settings)!
    expect([up.dailyTarget, up.dailyNew, up.maxAttempts, up.pauseDays, up.v]).toEqual([100, 25, 5, 90, 2])
    expect(up.slots).toEqual(DEFAULT_SETTINGS.slots)
    expect(up.holidays).toEqual(SPAIN_HOLIDAYS)
    expect('retryGapDays' in up).toBe(false)
    expect(upgradeSettings(up)).toBeNull()
  })
  it('keeps what the user picked', () => {
    const mine = [{ id: 'a', days: [1, 3], start: '09:30', minutes: 120 }]
    const up = upgradeSettings({ ...OLD, dailyTarget: 60, maxAttempts: 6, slots: mine } as unknown as Settings)!
    expect([up.dailyTarget, up.maxAttempts, up.slots]).toEqual([60, 6, mine])
  })
  it('gives contacts a step and pauses the ones the old version closed for not answering', () => {
    const lastCallAt = zoned(2027, 1, 22, 11).toISOString()
    const closed = upgradeContact(contact({ stage: 'lost', lastOutcome: 'no_answer', attempts: 4, lastCallAt, step: undefined }), S)!
    expect([closed.stage, closed.step, closed.retryAt]).toEqual(['paused', 4, zoned(2027, 4, 22, 10).toISOString()])
    const refused = upgradeContact(contact({ stage: 'lost', lastOutcome: 'not_interested', attempts: 1, lastCallAt, step: undefined }), S)!
    expect([refused.stage, refused.step]).toEqual(['lost', 1])
    expect(upgradeContact(contact({ step: 0 }), S)).toBeNull()
  })
})

describe('calendar file', () => {
  it("uses Spain's time and skips holidays", () => {
    const ics = sessionsIcs(DEFAULT_SETTINGS.slots, 'https://example.test/', SPAIN_HOLIDAYS, zoned(2026, 12, 21, 12))
    expect(ics).toContain('BEGIN:VTIMEZONE')
    expect(ics).toContain('DTSTART;TZID=Europe/Madrid:20261222T100000')
    expect(ics).toContain('DTSTART;TZID=Europe/Madrid:20261222T163000')
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU,WE,TH,FR')
    expect(ics).toContain('EXDATE;TZID=Europe/Madrid:20261225T100000')
  })
})
