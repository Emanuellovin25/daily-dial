import type { Settings } from '../types'
import { addDays, atTime, dayKey, fmtDate, minuteOfDay, weekday } from './dates'

/** Which days you call: the weekdays of your calling sessions, minus holidays. */
export interface Cal {
  days: number[]
  holidays: Set<string>
}

const WEEKDAYS = [1, 2, 3, 4, 5]

export function calOf(s: Pick<Settings, 'slots' | 'holidays'>): Cal {
  const days = [...new Set(s.slots.flatMap((x) => x.days))]
  return { days: days.length ? days : WEEKDAYS, holidays: new Set(s.holidays ?? []) }
}

export const isHoliday = (d: Date, cal: Cal) => cal.holidays.has(dayKey(d))

export const isCallDay = (d: Date, cal: Cal) => cal.days.includes(weekday(d)) && !isHoliday(d, cal)

/** The first calling day on or after d (after d when strict), same time of day. */
export function nextCallDay(d: Date, cal: Cal, strict = false): Date {
  let x = strict ? addDays(d, 1) : d
  for (let i = 0; i < 60 && !isCallDay(x, cal); i++) x = addDays(x, 1)
  return x
}

/** Moves n calling days forward, keeping the time of day. */
export function addCallDays(d: Date, n: number, cal: Cal): Date {
  let x = d
  for (let i = 0; i < Math.max(1, n); i++) x = nextCallDay(x, cal, true)
  return x
}

/** Start time of the first session in the morning or afternoon, for timing calls. */
export function halfStart(s: Pick<Settings, 'slots'>, h: 'am' | 'pm'): string {
  const starts = s.slots.map((x) => x.start).sort()
  const found = h === 'am' ? starts.find((t) => t < '15:00') : starts.find((t) => t >= '15:00')
  return found ?? (h === 'am' ? '10:00' : '16:30')
}

/** "Tomorrow", or the weekday name when the next calling day is later. */
export function callDayLabel(d: Date, now: Date): string {
  if (dayKey(d) === dayKey(now)) return 'Today'
  if (dayKey(d) === dayKey(addDays(now, 1))) return 'Tomorrow'
  return fmtDate(d, { weekday: 'long' })
}

export const atCallTime = (d: Date, s: Pick<Settings, 'slots'>, h: 'am' | 'pm') => atTime(d, halfStart(s, h))

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** One-tap times for a promised call-back or a meeting, all in Spain's time and on calling days. */
export function quickTimes(kind: 'callback' | 'meeting', now: Date, cal: Cal): { label: string; at: Date }[] {
  const m = minuteOfDay(now)
  const d1 = nextCallDay(now, cal, true)
  const d2 = nextCallDay(d1, cal, true)
  const at = (d: Date, t: string, label?: string) => ({ label: label ?? `${callDayLabel(d, now)} ${t}`, at: atTime(d, t) })
  const out: { label: string; at: Date }[] = []
  if (kind === 'callback') {
    if (m < 19 * 60) {
      const t = hm(Math.ceil((m + 60) / 15) * 15)
      out.push(at(now, t, `In an hour, ${t}`))
    }
    if (m < 15 * 60) out.push(at(now, '16:30', 'Today 16:30'))
    const week = nextCallDay(addDays(now, 7), cal)
    out.push(at(d1, '10:00'), at(d1, '16:30'), at(d2, '10:00'), at(week, '10:00', `${fmtDate(week, { weekday: 'short', day: 'numeric', month: 'short' })} 10:00`))
  } else out.push(at(d1, '10:00'), at(d1, '16:00'), at(d2, '10:00'), at(d2, '16:00'))
  const seen = new Set<number>()
  return out.filter((x) => !seen.has(x.at.getTime()) && !!seen.add(x.at.getTime()))
}
