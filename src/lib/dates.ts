export const iso = (d: Date = new Date()) => d.toISOString()

const pad = (n: number) => String(n).padStart(2, '0')

/** Local calendar day key, YYYY-MM-DD. */
export function dayKey(d: Date | string = new Date()): string {
  const x = typeof d === 'string' ? new Date(d) : d
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
}

export function startOfDay(d: Date = new Date()): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

export function endOfDay(d: Date = new Date()): Date {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6

/** Adds n working days (Mon–Fri). */
export function addBusinessDays(d: Date, n: number): Date {
  let x = new Date(d)
  let left = n
  while (left > 0) {
    x = addDays(x, 1)
    if (!isWeekend(x)) left--
  }
  return x
}

/** Sets local time from "HH:MM". */
export function atTime(d: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number)
  const x = new Date(d)
  x.setHours(h || 0, m || 0, 0, 0)
  return x
}

export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/** Value for <input type="datetime-local">. */
export const toLocalInput = (d: Date) => `${dayKey(d)}T${hhmm(d)}`

export function fmtWhen(isoStr: string, now = new Date()): string {
  const d = new Date(isoStr)
  const k = dayKey(d)
  const t = hhmm(d)
  if (k === dayKey(now)) return `Today ${t}`
  if (k === dayKey(addDays(now, 1))) return `Tomorrow ${t}`
  if (k === dayKey(addDays(now, -1))) return `Yesterday ${t}`
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' }) + ` ${t}`
}

export function fmtDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

export const uid = () => crypto.randomUUID()
