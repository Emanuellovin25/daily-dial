/**
 * Dates and times in Spain's time zone, whatever the device's own zone is.
 * The clinics are in Spain, so "today", "10:00" and "Tuesday" always mean Madrid.
 */
export const TZ = 'Europe/Madrid'

export const iso = (d: Date = new Date()) => d.toISOString()

const pad = (n: number) => String(n).padStart(2, '0')

const HOUR = 3_600_000
const offsetFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
})
const offsets = new Map<number, number>()

/** Minutes Madrid is ahead of UTC at instant t. Madrid changes offset on the hour, so one lookup per hour is exact. */
function offsetMin(t: number): number {
  const k = Math.floor(t / HOUR)
  let o = offsets.get(k)
  if (o === undefined) {
    const p: Record<string, string> = {}
    for (const x of offsetFmt.formatToParts(new Date(k * HOUR))) p[x.type] = x.value
    o = (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - k * HOUR) / 60_000
    offsets.set(k, o)
  }
  return o
}

export interface Parts {
  y: number
  /** 1–12 */
  m: number
  d: number
  h: number
  min: number
  /** 0 = Sunday … 6 = Saturday */
  dow: number
}

/** Madrid wall-clock parts of an instant. */
export function parts(d: Date | string | number): Parts {
  const t = typeof d === 'number' ? d : new Date(d).getTime()
  const x = new Date(t + offsetMin(t) * 60_000)
  return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate(), h: x.getUTCHours(), min: x.getUTCMinutes(), dow: x.getUTCDay() }
}

/** The instant of a Madrid wall-clock time. Day and month overflow roll over (day 32 is the 1st of next month). */
export function zoned(y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0): Date {
  const guess = Date.UTC(y, m - 1, d, h, min, s, ms)
  const first = guess - offsetMin(guess) * 60_000
  return new Date(guess - offsetMin(first) * 60_000)
}

/** Madrid calendar day key, YYYY-MM-DD. */
export function dayKey(d: Date | string | number = new Date()): string {
  const p = parts(d)
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`
}

/** Start of a Madrid day given as YYYY-MM-DD, optionally at HH:MM. */
export function fromKey(key: string, hhmm = '00:00'): Date {
  const [y, m, d] = key.split('-').map(Number)
  const [h, min] = hhmm.split(':').map(Number)
  return zoned(y, m, d, h || 0, min || 0)
}

export const weekday = (d: Date) => parts(d).dow

export function startOfDay(d: Date = new Date()): Date {
  const p = parts(d)
  return zoned(p.y, p.m, p.d)
}

export function endOfDay(d: Date = new Date()): Date {
  const p = parts(d)
  return new Date(zoned(p.y, p.m, p.d + 1).getTime() - 1)
}

/** Adds n calendar days in Madrid, keeping the wall-clock time. */
export function addDays(d: Date, n: number): Date {
  const p = parts(d)
  const t = d.getTime()
  return zoned(p.y, p.m, p.d + n, p.h, p.min, Math.floor((t / 1000) % 60), t % 1000)
}

/** The same Madrid day at "HH:MM". */
export function atTime(d: Date, hhmm: string): Date {
  const p = parts(d)
  const [h, min] = hhmm.split(':').map(Number)
  return zoned(p.y, p.m, p.d, h || 0, min || 0)
}

export function hhmm(d: Date): string {
  const p = parts(d)
  return `${pad(p.h)}:${pad(p.min)}`
}

/** Minutes since Madrid midnight. */
export const minuteOfDay = (d: Date) => {
  const p = parts(d)
  return p.h * 60 + p.min
}

/** Before 15:00 is the morning; clinics close for lunch around then. */
export const half = (d: Date): 'am' | 'pm' => (parts(d).h < 15 ? 'am' : 'pm')

/** Value for <input type="datetime-local">, in Madrid time. */
export const toLocalInput = (d: Date) => `${dayKey(d)}T${hhmm(d)}`

/** Reads an <input type="datetime-local"> value as Madrid time. */
export function fromLocalInput(v: string): Date {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  return m ? zoned(+m[1], +m[2], +m[3], +m[4], +m[5]) : new Date(NaN)
}

/** Formats a date in Madrid time. */
export const fmtDate = (d: Date | string, opts: Intl.DateTimeFormatOptions) =>
  new Date(d).toLocaleDateString('en-GB', { ...opts, timeZone: TZ })

export function fmtWhen(isoStr: string, now = new Date()): string {
  const d = new Date(isoStr)
  const k = dayKey(d)
  const t = hhmm(d)
  if (k === dayKey(now)) return `Today ${t}`
  if (k === dayKey(addDays(now, 1))) return `Tomorrow ${t}`
  if (k === dayKey(addDays(now, -1))) return `Yesterday ${t}`
  const sameYear = parts(d).y === parts(now).y
  return fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' }) + ` ${t}`
}

export function fmtDay(key: string): string {
  return fmtDate(fromKey(key, '12:00'), { weekday: 'long', day: 'numeric', month: 'long' })
}

export const uid = () => crypto.randomUUID()
