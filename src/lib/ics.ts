import type { SessionSlot } from '../types'
import { atTime, dayKey } from './dates'

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

const stamp = (d: Date) =>
  `${dayKey(d).replace(/-/g, '')}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`

const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

const esc = (s: string) => s.replace(/[\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n')

/** First date on or after today that falls on one of the slot's days. */
function firstOccurrence(slot: SessionSlot, from = new Date()): Date {
  for (let i = 0; i < 7; i++) {
    const d = new Date(from)
    d.setDate(d.getDate() + i)
    if (slot.days.includes(d.getDay())) return atTime(d, slot.start)
  }
  return atTime(from, slot.start)
}

/** Weekly recurring calendar events for the calling sessions, with a 10-minute reminder. Times are local ("floating"). */
export function sessionsIcs(slots: SessionSlot[], appUrl: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daily Dial//EN', 'CALSCALE:GREGORIAN']
  for (const s of slots.filter((x) => x.days.length)) {
    const start = firstOccurrence(s)
    const end = new Date(start.getTime() + s.minutes * 60_000)
    lines.push(
      'BEGIN:VEVENT',
      `UID:daily-dial-${s.id}@daily-dial`,
      `DTSTAMP:${utcStamp(new Date())}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${s.days.map((d) => BYDAY[d]).join(',')}`,
      `SUMMARY:${esc('Calling session')}`,
      `DESCRIPTION:${esc('Open Daily Dial and start the session: ' + appUrl)}`,
      `URL:${appUrl}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Calling session starts in 10 minutes',
      'TRIGGER:-PT10M',
      'END:VALARM',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.join('\r\n') + '\r\n'
}

export function eventIcs(opts: { id: string; title: string; start: Date; minutes: number; description?: string }): string {
  const end = new Date(opts.start.getTime() + opts.minutes * 60_000)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Daily Dial//EN',
    'BEGIN:VEVENT',
    `UID:${opts.id}@daily-dial`,
    `DTSTAMP:${utcStamp(new Date())}`,
    `DTSTART:${stamp(opts.start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(opts.title)}`,
    `DESCRIPTION:${esc(opts.description ?? '')}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(opts.title)}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n') + '\r\n'
}

export function download(filename: string, content: string, type = 'text/calendar') {
  const blob = new Blob([content], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

/** Next session start from now, if any slots exist. */
export function nextSession(slots: SessionSlot[], now = new Date()): { start: Date; end: Date; slot: SessionSlot } | null {
  let best: { start: Date; end: Date; slot: SessionSlot } | null = null
  for (const slot of slots) {
    for (let i = 0; i < 8; i++) {
      const d = new Date(now)
      d.setDate(d.getDate() + i)
      if (!slot.days.includes(d.getDay())) continue
      const start = atTime(d, slot.start)
      const end = new Date(start.getTime() + slot.minutes * 60_000)
      if (end <= now) continue
      if (!best || start < best.start) best = { start, end, slot }
      break
    }
  }
  return best
}
