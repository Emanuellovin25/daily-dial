import Papa from 'papaparse'
import { normalizePhone } from './phone'

export type Field =
  | 'company'
  | 'person'
  | 'email'
  | 'phone'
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

/** Header synonyms in English, Spanish and Romanian. First match wins. */
const SYNONYMS: [Field, string[]][] = [
  ['phone', ['phone', 'telefon', 'telefono', 'tel', 'mobile', 'movil', 'phone number', 'numar telefon']],
  ['company', ['business name', 'company', 'company name', 'empresa', 'firma', 'nume clinica', 'clinica', 'nume firma', 'business', 'negocio', 'nombre']],
  ['person', ['contact name', 'contact', 'person', 'persona', 'nume contact', 'reprezentant legal administratori', 'decision maker', 'owner']],
  ['website', ['website', 'website url', 'web', 'site', 'url', 'pagina web']],
  ['address', ['adresa completa', 'adresa', 'address', 'direccion', 'full address']],
  ['area', ['area', 'zona', 'zona oras', 'zona cartier', 'cartier', 'oras', 'city', 'ciudad', 'localidad', 'barrio']],
  ['rating', ['nota', 'nota rating', 'rating', 'valoracion']],
  ['reviews', ['reviews', 'recenzii', 'numar recenzii', 'resenas', 'reseñas']],
  ['hours', ['orar saptamanal', 'orar', 'hours', 'horario', 'opening hours']],
  ['tier', ['lead tier', 'tier']],
  ['notes', ['notes', 'note', 'notas', 'notite']],
  ['email', ['email', 'e mail', 'mail', 'correo', 'correo electronico']],
  ['hook', ['hook', 'opening detail', 'detaliu de deschidere', 'detaliu', 'gancho', 'detalle']],
]

/** Columns that only make sense inside another tool; ignored by default. */
const SKIP_BY_DEFAULT = ['opportunity name', 'pipeline', 'opportunity status', 'call status', 'call order', 'has website']

export function guessField(header: string, taken: Set<Field>): Field {
  const h = norm(header)
  if (!h) return 'skip'
  if (SKIP_BY_DEFAULT.includes(h)) return 'skip'
  for (const [field, words] of SYNONYMS) {
    if (taken.has(field)) continue
    if (words.some((w) => norm(w) === h)) return field
  }
  return 'extra'
}

export function guessMapping(headers: string[]): Field[] {
  const taken = new Set<Field>()
  return headers.map((h) => {
    const f = guessField(h, taken)
    if (f !== 'extra' && f !== 'skip') taken.add(f)
    return f
  })
}

/** Finds the header row: the first of the first 10 rows that has a phone-like column title. */
export function findHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const m = guessMapping(rows[i].map((c) => String(c ?? '')))
    if (m.includes('phone')) return i
  }
  return 0
}

export interface ParsedRow {
  phone: string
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
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).normalize('NFKC').replace(/\s+/g, ' ').trim())

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) && str(v) !== '' ? n : undefined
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

export function mapRows(
  headers: string[],
  rows: unknown[][],
  mapping: Field[],
  countryCode: string,
): { rows: ParsedRow[]; noPhone: number } {
  const out: ParsedRow[] = []
  let noPhone = 0
  for (const r of rows) {
    if (!r || r.every((c) => str(c) === '')) continue
    const p: ParsedRow = { phone: '', company: '', extras: {} }
    mapping.forEach((f, i) => {
      const v = r[i]
      if (f === 'skip' || str(v) === '') return
      switch (f) {
        case 'phone':
          p.phone = normalizePhone(v, countryCode) ?? ''
          break
        case 'rating':
          p.rating = num(v)
          break
        case 'reviews':
          p.reviews = num(v)
          break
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
    if (!p.phone) {
      noPhone++
      continue
    }
    if (!p.company) p.company = p.person || p.phone
    if (p.person && norm(p.person) === norm(p.company)) delete p.person
    out.push(p)
  }
  return { rows: out, noPhone }
}

export async function readFile(file: File): Promise<{ sheet: string; data: unknown[][] }[]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.xlsx')) {
    const { default: readXlsx } = await import('read-excel-file/browser')
    const sheets = await readXlsx(file)
    return sheets.map((s) => ({ sheet: s.sheet, data: s.data as unknown[][] }))
  }
  if (name.endsWith('.xls')) throw new Error('Old .xls files are not supported. Save it as .xlsx or .csv first.')
  const text = await file.text()
  return [{ sheet: file.name, data: parseCsv(text) }]
}

export function parseCsv(text: string): unknown[][] {
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: true })
  return res.data
}
