import { describe, expect, it } from 'vitest'
import { normalizePhone, formatPhone } from '../src/lib/phone'
import { openStatus, parseHours } from '../src/lib/hours'
import { guessMapping, mapRows, safeUrl } from '../src/lib/importer'
import { applyOutcome, orderNew, selectPlan, sessionOrder } from '../src/lib/queue'
import { perList, streak, summarize } from '../src/lib/stats'
import { calOf } from '../src/lib/calendar'
import { zoned } from '../src/lib/dates'
import { DEFAULT_SETTINGS } from '../src/db'
import type { Call, Contact } from '../src/types'

const contact = (over: Partial<Contact> = {}): Contact => ({
  id: Math.random().toString(36).slice(2),
  updatedAt: '',
  createdAt: '',
  phone: '+34600000000',
  company: 'Acme',
  extras: {},
  listIds: ['L1'],
  rank: 0,
  stage: 'new',
  attempts: 0,
  ...over,
})

describe('phone', () => {
  it('normalises Spanish numbers', () => {
    expect(normalizePhone('911 22 23 33')).toBe('+34911222333')
    expect(normalizePhone('+34611222333')).toBe('+34611222333')
    expect(normalizePhone('0034 611 222 333')).toBe('+34611222333')
    expect(normalizePhone('34611222333')).toBe('+34611222333')
    expect(normalizePhone('622 33 34 44 / 912 000 000')).toBe('+34622333444')
    expect(normalizePhone('')).toBeNull()
    expect(normalizePhone('123')).toBeNull()
  })
  it('formats', () => expect(formatPhone('+34911222333')).toBe('+34 911 22 23 33'))
})

describe('hours', () => {
  const raw =
    'Monday: 9:00 AM – 8:00 PM; Tuesday: 10:00 AM – 1:30 PM, 4:00 – 8:00 PM; Wednesday: 12:00 – 8:00 PM; Saturday: Closed; Sunday: Open 24 hours'
  it('parses ranges, split days and missing AM/PM', () => {
    const w = parseHours(raw)!
    expect(w.get(1)).toEqual([[540, 1200]])
    expect(w.get(2)).toEqual([[600, 810], [960, 1200]])
    expect(w.get(3)).toEqual([[720, 1200]])
    expect(w.get(6)).toEqual([])
    expect(w.get(0)).toEqual([[0, 1440]])
  })
  it('says open or closed', () => {
    const tue = (h: number, m = 0) => zoned(2026, 12, 15, h, m) // 15 Dec 2026 is a Tuesday, Spain's time
    expect(openStatus(raw, tue(11)).state).toBe('open')
    expect(openStatus(raw, tue(14)).label).toBe('Closed · opens 16:00')
    expect(openStatus(raw, tue(21)).label).toBe('Closed for today')
    expect(openStatus(undefined, tue(11)).state).toBe('unknown')
  })
})

describe('import mapping', () => {
  it('maps the clinic Excel headers', () => {
    const m = guessMapping(['Nume Clinică', 'Cartier', 'Website URL', 'Telefon', 'Notă (Rating)', 'Număr Recenzii', 'Orar Săptămânal', 'Adresă Completă'])
    expect(m).toEqual(['company', 'area', 'website', 'phone', 'rating', 'reviews', 'hours', 'address'])
  })
  it('maps the GHL contractor CSV headers', () => {
    const h = ['Contact Name', 'Business Name', 'Phone', 'Website', 'Area', 'Reviews', 'Phone Type', 'Has Website', 'Lead Tier', 'Tags', 'Call Order', 'Call Status', 'Opportunity Name', 'Pipeline', 'Opportunity Status']
    expect(guessMapping(h)).toEqual(['person', 'company', 'phone', 'website', 'area', 'reviews', 'extra', 'skip', 'tier', 'extra', 'skip', 'skip', 'skip', 'skip', 'skip'])
  })
  it('maps the BORME sheet, legal rep as contact person', () => {
    const m = guessMapping(['Regiune', 'Nume clinică', 'Zonă', 'Website', 'Telefon', 'Notă', 'Recenzii', 'Adresă', 'Reprezentant legal / administratori'])
    expect(m).toEqual(['extra', 'company', 'area', 'website', 'phone', 'rating', 'reviews', 'address', 'person'])
  })
  it('drops person when equal to company and skips rows without phone', () => {
    const headers = ['Contact Name', 'Business Name', 'Phone', 'Website']
    const { rows, noPhone } = mapRows(headers, [['Clima Demo', 'Clima Demo', '+34600111222', 'javascript:alert(1)'], ['X', 'X', '', '']], guessMapping(headers), '34')
    expect(noPhone).toBe(1)
    expect(rows[0].person).toBeUndefined()
    expect(rows[0].website).toBeUndefined()
  })
  it('only keeps http(s) links', () => {
    expect(safeUrl('www.a.es')).toBe('https://www.a.es/')
    expect(safeUrl('data:text/html,x')).toBeUndefined()
  })
})

describe('queue', () => {
  const s = { ...DEFAULT_SETTINGS }
  const plan = (o: Partial<Parameters<typeof selectPlan>[0]>) =>
    selectPlan({ followUpsDue: 0, retries: [], fresh: [], limits: { total: 10, fresh: 10 }, order: 'file', listFilter: null, date: new Date(), ...o })
  it('follow-ups and tries come first; new contacts fill the rest up to their limit', () => {
    const retries = Array.from({ length: 3 }, () => contact({ stage: 'attempted' }))
    const fresh = Array.from({ length: 20 }, (_, i) => contact({ rank: i }))
    const r = plan({ followUpsDue: 4, retries, fresh, limits: { total: 10, fresh: 2 } })
    expect(r.ids.length).toBe(5)
    expect(r.ids.slice(0, 3)).toEqual(retries.map((c) => c.id))
    expect(r.over).toBe(0)
  })
  it('respects the list filter', () => {
    const fresh = [contact({ listIds: ['A'] }), contact({ listIds: ['B'] })]
    expect(plan({ fresh, listFilter: ['B'] }).ids).toEqual([fresh[1].id])
  })
  it('best order puts A1 and more reviews first', () => {
    const a = contact({ tier: 'B1', reviews: 500 })
    const b = contact({ tier: 'A1', reviews: 10 })
    const c = contact({ tier: 'A1', reviews: 90 })
    expect(orderNew([a, b, c], 'best', 'x').map((x) => x.id)).toEqual([c.id, b.id, a.id])
  })
  it('random order is stable within a day', () => {
    const list = Array.from({ length: 30 }, (_, i) => contact({ rank: i }))
    expect(orderNew(list, 'random', '2026-12-18').map((x) => x.id)).toEqual(orderNew(list, 'random', '2026-12-18').map((x) => x.id))
  })
  it('no answer schedules the next call of the round on a calling day', () => {
    const now = zoned(2026, 12, 18, 10) // Friday morning
    const c1 = applyOutcome(contact(), 'no_answer', s, { now })
    expect([c1.stage, c1.step]).toEqual(['attempted', 1])
    // Monday is not a calling day, so call 2 is Tuesday, in the afternoon.
    expect(c1.retryAt).toBe(zoned(2026, 12, 22, 16, 30).toISOString())
  })
  it('a warm lead who does not answer stays a follow-up', () => {
    const c = applyOutcome(contact({ stage: 'interested', followUpAt: 'x', attempts: 2 }), 'no_answer', s, { now: zoned(2026, 12, 22, 11) })
    expect(c.stage).toBe('interested')
    expect(c.followUpAt).toBe(zoned(2026, 12, 23, 16, 30).toISOString())
  })
  it('call back sets a follow-up and the note', () => {
    const at = zoned(2026, 12, 22, 12).toISOString()
    const c = applyOutcome(contact(), 'callback', s, { followUpAt: at, note: 'Ask for Marta' })
    expect(c.stage).toBe('talked')
    expect(c.followUpAt).toBe(at)
    expect(c.notes).toContain('Ask for Marta')
  })
  it('do not call clears everything', () => {
    const c = applyOutcome(contact({ followUpAt: 'x', retryAt: 'y' }), 'dnc', s)
    expect([c.stage, c.followUpAt, c.retryAt]).toEqual(['dnc', undefined, undefined])
  })
  it('session puts closed places and later follow-ups last', () => {
    const now = zoned(2026, 12, 15, 14, 30) // Tuesday, lunch
    const closed = contact({ hours: 'Tuesday: 10:00 AM – 1:30 PM, 4:00 – 8:00 PM' })
    const open = contact({ hours: 'Tuesday: 9:00 AM – 8:00 PM' })
    const later = contact({ followUpAt: zoned(2026, 12, 15, 18).toISOString() })
    const order = sessionOrder(
      [
        { contact: later, kind: 'followup' },
        { contact: closed, kind: 'new' },
        { contact: open, kind: 'new' },
      ],
      now,
    )
    expect(order.map((o) => o.contact.id)).toEqual([open.id, closed.id, later.id])
  })
})

describe('streak', () => {
  const call = (d: Date): Call => ({ id: Math.random().toString(), updatedAt: '', contactId: 'c', at: d.toISOString(), outcome: 'no_answer' })
  const cal = calOf(DEFAULT_SETTINGS)
  it('counts calling days, skips the others, unfinished today does not break it', () => {
    const now = zoned(2026, 12, 22, 9) // Tuesday morning, nothing yet
    const calls = [zoned(2026, 12, 18, 10), zoned(2026, 12, 18, 11), zoned(2026, 12, 17, 10), zoned(2026, 12, 17, 11)].map(call)
    expect(streak(calls, 2, cal, now)).toBe(2)
  })
})

describe('stats totals', () => {
  const mk = (outcome: Call['outcome'], contactId = 'c1'): Call => ({ id: Math.random().toString(), updatedAt: '', contactId, at: new Date().toISOString(), outcome })
  it('counts calls, answered and demos', () => {
    const calls = [mk('no_answer'), mk('busy'), mk('gatekeeper'), mk('not_interested'), mk('demo'), { ...mk('demo'), deleted: 1 as const }]
    expect(summarize(calls)).toEqual({ calls: 5, answered: 3, demos: 1 })
  })
  it('splits by list', () => {
    const lists: Record<string, string[]> = { a: ['L1'], b: ['L1', 'L2'] }
    const m = perList([mk('demo', 'a'), mk('no_answer', 'b')], (id) => lists[id])
    expect(m.get('L1')).toEqual({ calls: 2, answered: 1, demos: 1 })
    expect(m.get('L2')).toEqual({ calls: 1, answered: 0, demos: 0 })
  })
})
