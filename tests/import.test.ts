import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, db, save } from '../src/db'
import { freeListName, importRows, logCall, setListKind } from '../src/lib/actions'
import { findHeaderRow, guessKind, guessMapping, leadSheets, mapRows, parseReviews, readFile } from '../src/lib/importer'
import { normalizePhone, normalizePhones } from '../src/lib/phone'
import { dealValue, landsIn } from '../src/lib/pipeline'
import { fillScript, scriptText } from '../src/lib/scripts'
import { applyRemote } from '../src/lib/sync'
import type { Contact } from '../src/types'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

/** The matched fields only, as "title→field". */
const matched = (headers: string[]) =>
  guessMapping(headers)
    .map((f, i) => (f === 'extra' || f === 'skip' ? '' : `${headers[i]}→${f}`))
    .filter(Boolean)

describe('column titles of the lists in use', () => {
  it('contractors with ads', () => {
    expect(matched(['Categorie', 'Nume firmă', 'Owner (persoană)', 'Rol', 'Sursa owner', 'Titular legal', 'Telefon', 'Telefon 2', 'Alte telefoane', 'Website', 'Localitate', 'Provincie', 'Reclamă Google'])).toEqual([
      'Nume firmă→company', 'Owner (persoană)→person', 'Telefon→phone', 'Telefon 2→phone2', 'Alte telefoane→phone2', 'Website→website', 'Localitate→area',
    ])
  })
  it('the full clinic list: the clinic is the company, not its legal name', () => {
    expect(matched(['Firma', 'Clinică', 'Oraș', 'Telefon', 'WhatsApp', 'E-mail', 'Site', 'Recenzii Google', 'Administratori', 'Adresa principală'])).toEqual([
      'Clinică→company', 'Oraș→area', 'Telefon→phone', 'WhatsApp→phone2', 'E-mail→email', 'Site→website', 'Recenzii Google→reviews', 'Administratori→person', 'Adresa principală→address',
    ])
  })
  it('a bare "Nume" is the person next to a company, and the company on its own', () => {
    expect(matched(['Nume', 'Funcție', 'Companie', 'Telefon'])).toEqual(['Nume→person', 'Companie→company', 'Telefon→phone'])
    expect(matched(['Nume', 'Owner / administrator (BORME)', 'Telefon'])).toEqual(['Nume→company', 'Owner / administrator (BORME)→person', 'Telefon→phone'])
  })
  it('contractor export for the CRM', () => {
    expect(matched(['Business Name', 'Owner', 'Phone', 'Website', 'Area', 'Reviews', 'Phone Type', 'Lead Tier', 'Call Order', 'Other Phones', 'Province'])).toEqual([
      'Business Name→company', 'Owner→person', 'Phone→phone', 'Website→website', 'Area→area', 'Reviews→reviews', 'Lead Tier→tier', 'Other Phones→phone2',
    ])
  })
  it('finds the titles under a heading', () => {
    expect(findHeaderRow([['Leaduri: telefon verificat'], [], ['Telefon'], ['Clinică', 'Telefon', 'Site']])).toBe(3)
  })
})

describe('phone numbers', () => {
  it('takes every number in a cell', () => {
    expect(normalizePhones('911 111 111; 600 000 001 / 911111111')).toEqual(['+34911111111', '+34600000001'])
  })
  it('refuses numbers that are not Spanish instead of dialling them as Spanish', () => {
    for (const x of ['55 1234 5678', '(787) 123-4567', '011 4321-5678', '2212 3456', '+34 123', 'Fără telefon']) expect(normalizePhone(x)).toBeNull()
    expect(normalizePhone('+52 55 1234 5678')).toBe('+525512345678')
    expect(normalizePhone('0034 612 345 678')).toBe('+34612345678')
    expect(normalizePhone(34612345678)).toBe('+34612345678')
  })
})

describe('rows', () => {
  const read = (headers: string[], ...rows: unknown[][]) => mapRows(headers, rows, guessMapping(headers), '34')
  it('uses the second number when the first is missing, and the province when the town is', () => {
    const { rows } = read(['Nume firmă', 'Telefon', 'Telefon 2', 'Localitate', 'Provincie'], ['Reformas Demo', '', '600 111 222', '', 'Alicante'])
    expect(rows[0]).toMatchObject({ phone: '+34600111222', area: 'Alicante', extras: { Provincie: 'Alicante' } })
    expect(rows[0].phones).toBeUndefined()
  })
  it('tells a missing number from a foreign one', () => {
    const r = read(['Clinică', 'Telefon'], ['A', 'Fără telefon'], ['B', '55 1234 5678'], ['C', '912 345 678'])
    expect([r.rows.length, r.noPhone, r.badPhone]).toEqual([1, 1, 1])
  })
  it('reads reviews written as text, and dates', () => {
    expect(parseReviews('≈5,0 · 43 recenzii (Google)')).toEqual({ rating: 5, reviews: 43 })
    expect(parseReviews('4.8 (1.230)')).toEqual({ rating: 4.8, reviews: 1230 })
    expect(parseReviews('1.234')).toEqual({ reviews: 1234 })
    const { rows } = read(['Clinică', 'Telefon', 'Ultima afișare'], ['C', '912345678', new Date('2026-12-24T00:00:00Z')])
    expect(rows[0].extras['Ultima afișare']).toBe('2026-12-24')
  })
})

describe('sheets', () => {
  const H = ['Clinică', 'Telefon']
  const A = [['A', '911111111'], ['B', '911111112']]
  const B = [['C', '911111113']]
  it('ticks the sheets with leads, and not the summary, the repeats or the removed ones', () => {
    const got = leadSheets('Clinici.xlsx', [
      { sheet: 'Rezumat', data: [['Clinici', 42]] },
      { sheet: '1-2 locații', data: [['Pachet mic'], H, ...A] },
      { sheet: '3-5 locații', data: [['Pachet mare'], H, ...B] },
      { sheet: 'Toate', data: [H, ...A, ...B] },
      { sheet: 'Excluse', data: [H, ['D', '911111119']] },
    ])
    expect(got.map((s) => [s.sheet, s.ready, s.use])).toEqual([['1-2 locații', 2, true], ['3-5 locații', 1, true], ['Toate', 3, false], ['Excluse', 1, false]])
  })
  it('knows who a list is for', () => {
    expect(guessKind('Madrid.xlsx Madrid', ['Nume Clinică', 'Telefon'], [])).toBe('clinic')
    expect(guessKind('Fontaneros.xlsx Fontaneros', ['Nume firmă', 'Telefon'], [])).toBe('trade')
    expect(guessKind('Depozite dentare.xlsx', ['Firmă', 'Telefon', 'De ce poate recomanda'], [])).toBe('partner')
    expect(guessKind('Leads.xlsx Sheet1', ['Nume firmă', 'Telefon'], [['Clínica Dental Sol', '911111111']])).toBe('clinic')
    expect(guessKind('Leads.xlsx Sheet1', ['Nume firmă', 'Telefon'], [['Taller Sol', '911111111']])).toBe('trade')
  })
  it('says what to do with a Numbers file', async () => {
    await expect(readFile(new File([''], 'Leads.numbers'))).rejects.toThrow(/Export To/)
  })
})

describe('import', () => {
  const row = (phone: string, more = {}) => ({ phone, company: `C${phone}`, extras: {}, ...more })
  const byPhone = async (p: string) => (await db.contacts.where('phone').equals(p).first())!

  it('gives contacts the kind of their list, and changes it with the list', async () => {
    const { list } = await importRows('Fontaneros', 'f.xlsx', [row('+34911111111')], 'trade')
    expect((await byPhone('+34911111111')).kind).toBe('trade')
    await setListKind(list.id, 'partner')
    expect((await byPhone('+34911111111')).kind).toBe('partner')
    expect((await db.lists.get(list.id))!.kind).toBe('partner')
  })
  it('a refusal also blocks the other numbers of that business', async () => {
    await importRows('One', 'a.xlsx', [row('+34911111111', { phones: ['+34600000001'] })], 'trade')
    await logCall(await byPhone('+34911111111'), 'dnc')
    const r = await importRows('Two', 'b.xlsx', [row('+34600000001'), row('+34600000002')], 'trade')
    expect([r.added, r.refused]).toEqual([1, 1])
    expect(await byPhone('+34600000001')).toBeUndefined()
    expect((await byPhone('+34911111111')).stage).toBe('dnc')
  })
  it('keeps the numbers of both lists', async () => {
    await importRows('One', 'a.xlsx', [row('+34911111111')], 'trade')
    await importRows('Two', 'b.xlsx', [row('+34911111111', { phones: ['+34600000001'] })], 'trade')
    expect((await byPhone('+34911111111')).phones).toEqual(['+34600000001'])
  })
  it('two lists with the same name stay apart', () => {
    const now = new Date('2026-12-24T10:00:00Z')
    expect(freeListName('Reformas', [], now)).toBe('Reformas')
    expect(freeListName('Reformas', ['Reformas'], now)).toBe('Reformas · 24 Dec')
    expect(freeListName('Reformas', ['Reformas', 'Reformas · 24 Dec'], now)).toBe('Reformas · 24 Dec (2)')
  })
})

describe('scripts and values by kind of list', () => {
  const c = (kind?: Contact['kind'], more = {}): Contact => ({ id: 'x', updatedAt: '', createdAt: '', phone: '+34911111111', company: 'X', extras: {}, listIds: [], rank: 0, stage: 'new', attempts: 0, kind, ...more })
  it('never talks about patients to a contractor', () => {
    for (const k of ['first', 'boss', 'again', 'promised', 'afterLoom', 'email', 'test'] as const) expect(scriptText(k, DEFAULT_SETTINGS, 'trade')).not.toMatch(/paciente|implante|clínica/)
    expect(scriptText('first', DEFAULT_SETTINGS)).toMatch(/pacientes/)
  })
  it('every opener says it is a sales call and that they can refuse', () => {
    for (const kind of ['clinic', 'trade', 'partner'] as const) expect(scriptText('first', DEFAULT_SETTINGS, kind)).toMatch(/llamada comercial.*no les llame más/)
  })
  it('says one clean name and the right company', () => {
    const s = { ...DEFAULT_SETTINGS, company: 'Uno', companyBy: { trade: 'Dos' } }
    expect(fillScript('{person} / {company}', c('trade', { person: 'Apellido Demo Ana (administrador único); Ejemplo Demo Luis' }), s)).toBe('Apellido Demo Ana / Dos')
    expect(fillScript('{company}', c(), s)).toBe('Uno')
  })
  it('values a deal by kind unless it has its own', () => {
    const s = { dealValue: 2497, dealValueBy: { trade: 649 } }
    expect([dealValue(c(), s), dealValue(c('trade'), s), dealValue(c('trade', { value: 900 }), s), dealValue(c('partner'), s)]).toEqual([2497, 649, 900, 2497])
  })
  it('names the place in the pipeline', () => {
    expect((['attempted', 'talked', 'test', 'demo', 'dnc', 'invalid'] as const).map((stage) => landsIn(c('trade', { stage })))).toEqual(['Trying to reach', 'Interested', 'Test', 'Meeting', 'Do not call', 'Wrong number'])
  })
})

describe('sync', () => {
  const base = { phone: '+34911111111', company: 'X', extras: {}, listIds: [], rank: 0, attempts: 0, step: 0, createdAt: '' }
  it('an old copy waiting on this device does not beat a newer call from the other one', async () => {
    await save('contacts', [{ ...base, id: 'c', stage: 'new', updatedAt: '' } as Contact])
    const later = new Date(Date.now() + 60_000).toISOString()
    await applyRemote([{ kind: 'contacts', id: 'c', data: { ...base, id: 'c', stage: 'demo', updatedAt: later }, updated_at: later }])
    expect((await db.contacts.get('c'))!.stage).toBe('demo')
    expect(await db.outbox.count()).toBe(0)
  })
  it('a newer change made here stays and waits to be sent', async () => {
    await save('contacts', [{ ...base, id: 'c', stage: 'demo', updatedAt: '' } as Contact])
    const old = '2020-01-01T00:00:00.000Z'
    await applyRemote([{ kind: 'contacts', id: 'c', data: { ...base, id: 'c', stage: 'new', updatedAt: old }, updated_at: old }])
    expect((await db.contacts.get('c'))!.stage).toBe('demo')
    expect(await db.outbox.count()).toBe(1)
  })
})
