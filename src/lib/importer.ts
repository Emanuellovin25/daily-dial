import Papa from 'papaparse'
import { KIND_LABEL, type ListKind } from '../types'
import { normalizePhones } from './phone'

export type Field =
  | 'company'
  | 'person'
  | 'email'
  | 'phone'
  | 'phone2'
  | 'website'
  | 'area'
  | 'address'
  | 'rating'
  | 'reviews'
  | 'hours'
  | 'tier'
  | 'notes'
  | 'hook'
  | 'extra'
  | 'skip'

export const FIELD_LABEL: Record<Field, string> = {
  company: 'Company',
  person: 'Contact person',
  email: 'Email',
  phone: 'Phone',
  phone2: 'Other phone',
  website: 'Website',
  area: 'Area / city',
  address: 'Address',
  rating: 'Rating',
  reviews: 'Reviews',
  hours: 'Opening hours',
  tier: 'Tier',
  notes: 'Notes',
  hook: 'Opening detail',
  extra: 'Keep as extra info',
  skip: 'Ignore',
}

export const norm = (s: string) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * Column titles in English, Spanish and Romanian, without accents or punctuation, best match first:
 * a file with both "Clinică" and "Firma" (the legal name) gets its company from "Clinică".
 */
const SYNONYMS: [Field, string[]][] = [
  ['phone', ['telefon', 'phone', 'telefono', 'phone number', 'numar telefon', 'numar de telefon', 'numero de telefono', 'tel', 'mobile', 'movil', 'mobil']],
  [
    'company',
    [
      'nume clinica', 'clinica', 'nombre clinica', 'clinic', 'clinic name', 'business name', 'nume firma', 'company name', 'nombre comercial', 'nombre empresa',
      'company', 'companie', 'nume companie', 'empresa', 'negocio', 'business', 'firma', 'clinica grup', 'denumire', 'razon social',
    ],
  ],
  [
    'person',
    [
      'owner', 'owner persoana', 'contact name', 'nume contact', 'persoana de contact', 'persona de contacto', 'decision maker', 'nume patron', 'patron', 'contact', 'person', 'persona', 'persoana',
      'reprezentant legal administratori', 'owner administrator', 'administratori', 'administrator', 'administrador', 'administradores',
    ],
  ],
  ['website', ['website', 'website url', 'web', 'site', 'pagina web', 'sitio web', 'url']],
  ['address', ['adresa completa', 'adresa', 'address', 'full address', 'direccion', 'adresa principala']],
  ['area', ['zona oras', 'oras', 'localitate', 'city', 'ciudad', 'localidad', 'municipio', 'area', 'zona cartier', 'cartier', 'zona', 'barrio']],
  ['rating', ['nota rating', 'nota', 'rating', 'valoracion']],
  ['reviews', ['numar recenzii', 'recenzii', 'recenzii google', 'reviews', 'google reviews', 'resenas', 'opiniones']],
  ['hours', ['orar saptamanal', 'orar', 'hours', 'opening hours', 'horario']],
  ['tier', ['lead tier', 'tier', 'prioritate']],
  ['notes', ['notes', 'note', 'notas', 'notite', 'observatii']],
  ['email', ['email', 'e mail', 'mail', 'correo', 'correo electronico']],
  ['hook', ['hook', 'opening detail', 'detaliu de deschidere', 'detaliu', 'gancho', 'detalle']],
]

/** Any number of columns can hold other numbers of the same business. */
const OTHER_PHONES = ['telefon 2', 'telefon 3', 'alte telefoane', 'phone 2', 'other phone', 'other phones', 'telefono 2', 'otros telefonos', 'whatsapp', 'telefon mobil', 'telefono movil', 'mobile', 'movil', 'mobil']

/** A bare "name" is the person when the file also has a company column, else the company. */
const NAME = ['nume', 'name', 'nombre']

/** Used for the area when the town is missing. The column also stays in the extra info. */
const PROVINCE = ['provincie', 'province', 'provincia', 'judet', 'regiune', 'region', 'comunidad']

/** Columns that only make sense inside another tool; ignored by default. */
const SKIP_BY_DEFAULT = ['opportunity name', 'pipeline', 'opportunity status', 'call status', 'call order', 'has website', 'verifica in registru', 'cheie registru']

/** A title as written, then without what is in brackets: "Owner / administrator (BORME)" → "owner administrator". */
const titles = (header: string) => [norm(header), norm(header.replace(/\([^)]*\)/g, ' '))]

export function guessMapping(headers: string[]): Field[] {
  const names = headers.map(titles)
  const out: Field[] = names.map(([h]) => (!h || SKIP_BY_DEFAULT.includes(h) ? 'skip' : 'extra'))
  const find = (word: string) => names.findIndex((n, i) => out[i] === 'extra' && n.includes(word))
  const claim = (field: Field, words: string[]) => {
    for (const w of words) {
      const i = find(w)
      if (i < 0) continue
      out[i] = field
      return
    }
  }
  for (const [field, words] of SYNONYMS) claim(field, words)
  if (!out.includes('company')) claim('company', NAME)
  else if (!out.includes('person')) claim('person', NAME)
  names.forEach((n, i) => {
    if (out[i] === 'extra' && n.some((x) => OTHER_PHONES.includes(x))) out[i] = 'phone2'
  })
  return out
}

/** Finds the header row: the best matched of the first 15 rows that have a phone column. */
export function findHeaderRow(rows: unknown[][]): number {
  let best = 0
  let score = 0
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const m = guessMapping(rows[i].map((c) => String(c ?? '')))
    if (!m.includes('phone')) continue
    const n = m.filter((f) => f !== 'extra' && f !== 'skip').length
    if (n > score) [best, score] = [i, n]
  }
  return best
}

export interface ParsedRow {
  phone: string
  phones?: string[]
  company: string
  person?: string
  email?: string
  hook?: string
  website?: string
  area?: string
  address?: string
  rating?: number
  reviews?: number
  hours?: string
  tier?: string
  notes?: string
  extras: Record<string, string>
}

// NFKC turns "fancy" Unicode letters some businesses use (𝐂𝐞𝐫𝐫𝐚𝐣𝐞𝐫𝐨𝐬) into plain ones, so search works.
const str = (v: unknown) =>
  v === null || v === undefined ? '' : v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)) : String(v).normalize('NFKC').replace(/\s+/g, ' ').trim()

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) && str(v) !== '' ? n : undefined
}

/** Reads a reviews cell: 712, "1.234", "4,8 (230)" or "≈5,0 · 43 recenzii (Google)". */
export function parseReviews(v: unknown): { rating?: number; reviews?: number } {
  if (typeof v === 'number') return { reviews: v }
  const t = str(v)
  const whole = (x: string) => Number(x.replace(/[.,\s]/g, ''))
  if (/^\d{1,3}([.,]\d{3})+$|^\d+$/.test(t)) return { reviews: whole(t) }
  const rating = t.match(/(?:^|[^\d.,])([1-5][.,]\d)(?!\d)/)?.[1]
  const reviews = (t.match(/(\d[\d.,]*)\s*(?:recenzii|reviews|rese|opinion)/i) ?? t.match(/\((\d[\d.,]*)\)/))?.[1]
  return { rating: rating ? num(rating) : undefined, reviews: reviews ? whole(reviews) : undefined }
}

/** Only http(s) links are kept, so a crafted cell cannot become a javascript: link. */
export function safeUrl(v: unknown): string | undefined {
  let s = str(v)
  if (!s) return undefined
  if (!/^[a-z]+:\/\//i.test(s)) s = 'https://' + s
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined
  } catch {
    return undefined
  }
}

export interface Mapped {
  rows: ParsedRow[]
  /** Rows with no number at all. */
  noPhone: number
  /** Rows whose number is not a real one for the country, e.g. a clinic in Mexico. */
  badPhone: number
}

export function mapRows(headers: string[], rows: unknown[][], mapping: Field[], countryCode: string): Mapped {
  const out: ParsedRow[] = []
  let noPhone = 0
  let badPhone = 0
  const province = headers.findIndex((h, i) => mapping[i] === 'extra' && titles(h).some((t) => PROVINCE.includes(t)))
  for (const r of rows) {
    if (!r || r.every((c) => str(c) === '')) continue
    const p: ParsedRow = { phone: '', company: '', extras: {} }
    const main: string[] = []
    const others: string[] = []
    let digits = false
    mapping.forEach((f, i) => {
      const v = r[i]
      if (f === 'skip' || str(v) === '') return
      switch (f) {
        case 'phone':
        case 'phone2':
          ;(f === 'phone' ? main : others).push(...normalizePhones(v, countryCode))
          digits ||= str(v).replace(/\D/g, '').length >= 6
          break
        case 'rating':
          p.rating = num(v) ?? p.rating
          break
        case 'reviews': {
          const x = parseReviews(v)
          p.reviews = x.reviews
          p.rating ??= x.rating
          break
        }
        case 'website':
          p.website = safeUrl(v)
          break
        case 'extra':
          p.extras[headers[i] || `Column ${i + 1}`] = str(v)
          break
        default:
          p[f] = str(v)
      }
    })
    const [first, ...rest] = [...new Set([...main, ...others])]
    if (!first) {
      if (digits) badPhone++
      else noPhone++
      continue
    }
    p.phone = first
    if (rest.length) p.phones = rest
    if (!p.area && province >= 0) p.area = str(r[province]) || undefined
    if (!p.company) p.company = p.person || p.phone
    if (p.person && norm(p.person) === norm(p.company)) delete p.person
    out.push(p)
  }
  return { rows: out, noPhone, badPhone }
}

export interface Sheet {
  sheet: string
  data: unknown[][]
}

/** One sheet of a file, ready to import: its columns and what to do with it by default. */
export interface LeadSheet {
  file: string
  sheet: string
  headers: string[]
  rows: unknown[][]
  mapping: Field[]
  /** How many rows have a number to call. */
  ready: number
  kind: ListKind
  /** Ticked for import by default. */
  use: boolean
  /** Why it is not ticked. */
  why?: string
}

/** Sheets with leads somebody took out on purpose. */
const REMOVED = /^(excluse|excluidos|scoase|excluded|removed|duplicate|duplicados)\b/

/**
 * Finds the sheets that hold leads. Summaries and notes have no numbers to call, so they are left out.
 * Sheets with removed leads, or that repeat the ones before them, are listed but not ticked.
 */
export function leadSheets(file: string, sheets: Sheet[], countryCode = '34'): LeadSheet[] {
  const seen = new Set<string>()
  const out: LeadSheet[] = []
  for (const { sheet, data } of sheets) {
    const h = findHeaderRow(data)
    const headers = Array.from(data[h] ?? [], (x) => String(x ?? '').trim())
    const rows = data.slice(h + 1)
    const mapping = guessMapping(headers)
    const phones = mapRows(headers, rows, mapping, countryCode).rows.map((r) => r.phone)
    if (!phones.length) continue
    const removed = REMOVED.test(norm(sheet))
    const repeats = phones.filter((p) => seen.has(p)).length >= phones.length * 0.9
    if (!removed) phones.forEach((p) => seen.add(p))
    out.push({
      file,
      sheet,
      headers,
      rows,
      mapping,
      ready: phones.length,
      kind: guessKind(`${file} ${sheet}`, headers, rows),
      use: !removed && !repeats,
      why: removed ? 'Removed leads' : repeats ? 'Same contacts as the sheets above' : undefined,
    })
  }
  return out
}

const CLINIC = /\b(clinic\w*|dent\w*|estetic\w*|odontolog\w*|dermatolog\w*|capilar|chirurgie|cirugia)\b/
const PARTNER = /\b(recomandator\w*|poate recomanda|partener\w*|partners?|laborato\w*|depozite|depositos)\b/
const TRADE =
  /\b(contractor\w*|reform\w*|renovari|electric\w*|fontaner\w*|instalator\w*|climatiza\w*|hvac|aerotermi\w*|carpinter\w*|tamplari|cerrajer\w*|lacatusi|pintor\w*|zugravi|limpieza|curatenie|jardiner\w*|gradinarit|piscin\w*|solar\w*|ventana\w*|geamuri|cristaler\w*|puertas|persiana\w*|toldo\w*|tejado\w*|acoperisuri|aislamiento\w*|impermeabiliza\w*|suelos|pardoseli|pladur|plagas|dezinsectie|mudanza\w*|mutari|talleres|desatasco\w*|desfundari|electrodomestic\w*|construccion\w*|marmol|metal|home services)\b/

/** Who a list is for, from its name alone. Null when the name doesn't say. */
export function kindFromName(name: string): ListKind | null {
  const t = norm(name)
  return PARTNER.test(t) ? 'partner' : TRADE.test(t) ? 'trade' : CLINIC.test(t) ? 'clinic' : null
}

/** Who a list is for, from its columns, its name, then its first rows. Anything else counts as contractors. */
export function guessKind(name: string, headers: string[], rows: unknown[][]): ListKind {
  const cols = norm(headers.join(' '))
  if (PARTNER.test(cols)) return 'partner'
  if (/\b(clinica|clinic)\b/.test(cols)) return 'clinic'
  const named = kindFromName(name)
  if (named) return named
  const sample = rows.slice(0, 40)
  const hits = sample.filter((r) => CLINIC.test(norm((r ?? []).map((c) => str(c)).join(' ')))).length
  return hits > sample.length / 2 ? 'clinic' : 'trade'
}

export const KINDS = Object.keys(KIND_LABEL) as ListKind[]

export async function readFile(file: File): Promise<Sheet[]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.xlsx')) {
    const { default: readXlsx } = await import('read-excel-file/browser')
    const sheets = await readXlsx(file)
    return sheets.map((s) => ({ sheet: s.sheet, data: s.data as unknown[][] }))
  }
  if (name.endsWith('.xls')) throw new Error(`${file.name}: old .xls files are not supported. Save it as .xlsx or .csv first.`)
  if (name.endsWith('.numbers')) throw new Error(`${file.name}: open it in Numbers and choose File → Export To → Excel, then import that file.`)
  const text = await file.text()
  return [{ sheet: file.name, data: parseCsv(text) }]
}

export function parseCsv(text: string): unknown[][] {
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: true })
  return res.data
}
