import { minuteOfDay, weekday } from './dates'

/**
 * Parses Google-Maps-style weekly hours, e.g.
 * "Monday: 9:00 AM – 8:00 PM; Tuesday: 10:00 AM – 1:30 PM, 4:00 – 8:00 PM; Saturday: Closed"
 */
export type Week = Map<number, [number, number][]>

const DAYS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
}

const clean = (s: string) =>
  s.replace(/[   ]/g, ' ').normalize('NFD').replace(/[̀-ͯ]/g, '')

function parseTime(t: string): { min: number; ampm?: 'am' | 'pm' } | null {
  const m = t.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i)
  if (!m) return null
  return { min: Number(m[1]) * 60 + Number(m[2] || 0), ampm: m[3]?.toLowerCase() as 'am' | 'pm' | undefined }
}

function to24(min: number, ampm?: 'am' | 'pm'): number {
  if (!ampm) return min
  let h = Math.floor(min / 60) % 12
  if (ampm === 'pm') h += 12
  return h * 60 + (min % 60)
}

export function parseHours(raw?: string): Week | null {
  if (!raw) return null
  const week: Week = new Map()
  for (const part of clean(raw).split(';')) {
    const idx = part.indexOf(':')
    if (idx < 0) continue
    const day = DAYS[part.slice(0, idx).trim().toLowerCase()]
    if (day === undefined) continue
    const val = part.slice(idx + 1).trim().toLowerCase()
    if (/closed|cerrado/.test(val)) { week.set(day, []); continue }
    if (/24 hours|24 horas/.test(val)) { week.set(day, [[0, 1440]]); continue }
    const ranges: [number, number][] = []
    for (const r of val.split(',')) {
      const [a, b] = r.split(/\s*[–—-]\s*/)
      if (!a || !b) continue
      const s = parseTime(a)
      const e = parseTime(b)
      if (!s || !e) continue
      const end = to24(e.min, e.ampm)
      let start = to24(s.min, s.ampm ?? e.ampm)
      if (!s.ampm && start > end) start = to24(s.min, 'am')
      ranges.push([start, end <= start ? end + 1440 : end])
    }
    week.set(day, ranges)
  }
  return week.size ? week : null
}

const fmt = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export type OpenState = 'open' | 'closed' | 'unknown'

/** Open or closed right now, in Spain's time. */
export function openStatus(raw: string | undefined, now = new Date()): { state: OpenState; label: string } {
  const week = parseHours(raw)
  if (!week) return { state: 'unknown', label: '' }
  const ranges = week.get(weekday(now))
  if (!ranges) return { state: 'unknown', label: '' }
  if (!ranges.length) return { state: 'closed', label: 'Closed today' }
  const m = minuteOfDay(now)
  for (const [s, e] of ranges) {
    if (m >= s && m < e) return { state: 'open', label: `Open · closes ${fmt(e)}` }
  }
  const next = ranges.find(([s]) => s > m)
  if (next) return { state: 'closed', label: `Closed · opens ${fmt(next[0])}` }
  return { state: 'closed', label: 'Closed for today' }
}

export function todayHours(raw: string | undefined, now = new Date()): string {
  const ranges = parseHours(raw)?.get(weekday(now))
  if (!ranges) return ''
  if (!ranges.length) return 'Closed'
  return ranges.map(([s, e]) => `${fmt(s)}–${fmt(e)}`).join(', ')
}
