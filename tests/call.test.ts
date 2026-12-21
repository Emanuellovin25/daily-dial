import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/db'
import { calOf, quickTimes } from '../src/lib/calendar'
import { dayKey, hhmm, zoned } from '../src/lib/dates'
import { guessMapping, mapRows } from '../src/lib/importer'
import { applyOutcome } from '../src/lib/queue'
import { DEFAULT_SCRIPTS, esDate, fillScript, openerFor, scriptText, toggleChip } from '../src/lib/scripts'
import type { Contact, Settings } from '../src/types'
import { CONNECTED, OUTCOMES } from '../src/types'

const S: Settings = { ...DEFAULT_SETTINGS, me: 'Ana', company: 'Dental Growth' }
const cal = calOf(S)
let n = 0
const contact = (over: Partial<Contact> = {}): Contact => ({
  id: `t${n++}`,
  updatedAt: '',
  createdAt: '',
  phone: '+34600555000',
  company: 'Clínica Prueba',
  extras: {},
  listIds: ['L1'],
  rank: n,
  stage: 'new',
  attempts: 0,
  step: 0,
  ...over,
})

// Monday 11 January 2027 is a rest day; Tuesday 12 is the first calling day of the week.
const TUE_11 = zoned(2027, 1, 12, 11, 0)

describe('scripts', () => {
  it('pick the opener for where the clinic is', () => {
    expect(openerFor(contact(), false)).toBe('first')
    expect(openerFor(contact({ stage: 'paused', attempts: 5, step: 5 }), false)).toBe('first')
    expect(openerFor(contact({ stage: 'attempted', attempts: 2, step: 2 }), false)).toBe('again')
    expect(openerFor(contact({ stage: 'talked', attempts: 1 }), true)).toBe('promised')
    expect(openerFor(contact({ stage: 'test', loomAt: TUE_11.toISOString() }), true)).toBe('afterLoom')
  })

  it('fill in names and Spanish day names in Spain time', () => {
    const c = contact({ stage: 'attempted', attempts: 1, step: 1, lastCallAt: zoned(2027, 1, 12, 23, 30).toISOString() })
    const t = fillScript(scriptText('again', S), c, S, zoned(2027, 1, 15, 10, 0))
    expect(t).toContain('soy Ana, de Dental Growth')
    // 23:30 in Madrid is still Tuesday the 12th, whatever the device's zone.
    expect(t).toContain('Les llamé el martes 12')
    expect(t).toContain('la persona que lleva los presupuestos')
    // Friday 15: the next calling days are Tuesday and Wednesday (Monday is a rest day).
    expect(fillScript(scriptText('boss', S), c, S, zoned(2027, 1, 15, 10, 0))).toContain('el martes a las 10 o el miércoles a las 16')
    expect(esDate(zoned(2027, 1, 13, 0, 30))).toBe('miércoles 13')
  })

  it('say who is calling, that it is a sales call and that they can say no', () => {
    for (const k of ['first', 'again', 'promised', 'afterLoom'] as const) {
      const t = DEFAULT_SCRIPTS[k]
      expect(t).toContain('{me}')
      expect(t).toContain('{company}')
      expect(t).toMatch(/no (les|le) llame más/)
      // The call after the Loom is one they agreed to on the first call; the others say it is a sales call.
      if (k !== 'afterLoom') expect(t).toMatch(/comercial/)
    }
  })

  it('keep your own wording, and the first Spanish placeholders still work', () => {
    const own = { ...S, scripts: { first: 'Buenos días, soy {yo} de {empresa}.' } }
    expect(fillScript(scriptText('first', own), contact(), own)).toBe('Buenos días, soy Ana de Dental Growth.')
    expect(scriptText('again', own)).toBe(DEFAULT_SCRIPTS.again)
    expect(fillScript('{nada}', contact(), S)).toBe('{nada}')
  })

  it('show where your name is missing', () => {
    expect(fillScript('{me}, {company}', contact(), DEFAULT_SETTINGS)).toBe('(your name), (your company)')
  })
})

describe('quick notes', () => {
  it('add and take out with a tap', () => {
    let note = ''
    note = toggleChip(note, 'Doctor decides')
    note = toggleChip(note, 'Voicemail')
    expect(note).toBe('Doctor decides; Voicemail')
    expect(toggleChip(note, 'Doctor decides')).toBe('Voicemail')
    expect(toggleChip('called at 10; ', 'Voicemail')).toBe('called at 10; Voicemail')
  })
})

describe('one-tap times', () => {
  it('offer call-backs today and on the next calling days, in Spain time', () => {
    const q = quickTimes('callback', TUE_11, cal)
    expect(q.map((x) => x.label)).toEqual(['In an hour, 12:00', 'Today 16:30', 'Tomorrow 10:00', 'Tomorrow 16:30', 'Thursday 10:00', 'Tue 19 Jan 10:00'])
    expect(q.map((x) => hhmm(x.at))).toEqual(['12:00', '16:30', '10:00', '16:30', '10:00', '10:00'])
    expect(dayKey(q[2].at)).toBe('2027-01-13')
  })

  it('skip rest days and holidays, and drop today late in the day', () => {
    // Friday 26 March 2027 is Good Friday; Thursday 25 at 19:30 leaves nothing today.
    const q = quickTimes('callback', zoned(2027, 3, 25, 19, 30), cal)
    expect(q.map((x) => dayKey(x.at))).toEqual(['2027-03-30', '2027-03-30', '2027-03-31', '2027-04-01'])
  })

  it('offer meetings on the next two calling days, morning and afternoon', () => {
    const q = quickTimes('meeting', zoned(2027, 1, 15, 12, 0), cal)
    expect(q.map((x) => x.label)).toEqual(['Tuesday 10:00', 'Tuesday 16:00', 'Wednesday 10:00', 'Wednesday 16:00'])
  })
})

describe('results', () => {
  it('are seven, in keyboard order', () => {
    expect(OUTCOMES).toEqual(['no_answer', 'gatekeeper', 'callback', 'test', 'demo', 'dnc', 'wrong_number'])
    expect(CONNECTED).toContain('test')
  })

  it('reception only counts as a call of the round, like no answer', () => {
    const c = applyOutcome(contact(), 'gatekeeper', S, { now: TUE_11, note: 'Doctor decides' })
    expect(c.stage).toBe('attempted')
    expect(c.step).toBe(1)
    expect(c.followUpAt).toBeUndefined()
    expect(hhmm(new Date(c.retryAt!))).toBe('16:30')
    expect(dayKey(new Date(c.retryAt!))).toBe('2027-01-13')
  })

  it('a yes to the test saves who agreed, how and when', () => {
    const c = applyOutcome(contact({ stage: 'attempted', attempts: 2, step: 2, retryAt: TUE_11.toISOString() }), 'test', S, {
      now: TUE_11,
      consent: { who: 'Dra. Prueba', channel: 'WhatsApp', to: '+34600555001' },
    })
    expect(c.stage).toBe('test')
    expect(c.consent).toEqual({ who: 'Dra. Prueba', channel: 'WhatsApp', to: '+34600555001', at: TUE_11.toISOString() })
    expect(c.retryAt).toBeUndefined()
    expect(c.followUpAt).toBeUndefined()
  })

  it('a call-back keeps a clinic in the test stage', () => {
    const at = zoned(2027, 1, 14, 10, 0).toISOString()
    const c = applyOutcome(contact({ stage: 'test', attempts: 3 }), 'callback', S, { now: TUE_11, followUpAt: at })
    expect(c.stage).toBe('test')
    expect(c.followUpAt).toBe(at)
  })

  it('a refusal blocks the number', () => {
    const c = applyOutcome(contact({ stage: 'attempted', attempts: 1, step: 1, retryAt: TUE_11.toISOString() }), 'dnc', S, { now: TUE_11 })
    expect(c.stage).toBe('dnc')
    expect(c.retryAt).toBeUndefined()
  })
})

describe('importing', () => {
  it('reads email and opening detail columns, in Spanish too', () => {
    const headers = ['Clínica', 'Teléfono', 'Correo', 'Gancho']
    const m = guessMapping(headers)
    expect(m).toEqual(['company', 'phone', 'email', 'hook'])
    const { rows } = mapRows(headers, [['Clínica Prueba', '600 555 002', 'hola@example.com', 'Tienen financiación a 24 meses']], m, '34')
    expect(rows[0]).toMatchObject({ email: 'hola@example.com', hook: 'Tienen financiación a 24 meses' })
  })
})
