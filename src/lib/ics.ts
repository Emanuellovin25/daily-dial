import type { Contact, SessionSlot } from '../types'
import { TZ, addDays, atTime, dayKey, fromKey, hhmm, weekday } from './dates'
import { formatPhone } from './phone'

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** Spain's wall-clock time, written with TZID so phones in another zone show the right hour. */
const stamp = (d: Date) => `${dayKey(d).replace(/-/g, '')}T${hhmm(d).replace(':', '')}00`

const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  `TZID:${TZ}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
]

const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** Text values escape backslash, semicolon and comma, and lines become \n (RFC 5545, 3.3.11). */
export const esc = (s: string) => s.replace(/[\\;,]/g, (m) => '\\' + m).replace(/\r?\n/g, '\\n')

/** First date on or after today that falls on one of the slot's days. */
function firstOccurrence(slot: SessionSlot, from = new Date()): Date {
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i)
    if (slot.days.includes(weekday(d))) return atTime(d, slot.start)
  }
  return atTime(from, slot.start)
}

/** Weekly recurring calendar events for the calling sessions, in Spain's time, skipping holidays, with a 10-minute reminder. */
export function sessionsIcs(slots: SessionSlot[], appUrl: string, holidays: string[] = [], now = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daily Dial//EN', 'CALSCALE:GREGORIAN', ...VTIMEZONE]
  const today = dayKey(now)
  for (const s of slots.filter((x) => x.days.length)) {
    const start = firstOccurrence(s, now)
    const end = new Date(start.getTime() + s.minutes * 60_000)
    const skip = holidays.filter((h) => h >= today && s.days.includes(weekday(fromKey(h, '12:00'))))
    lines.push(
      'BEGIN:VEVENT',
      `UID:daily-dial-${s.id}@daily-dial`,
      `DTSTAMP:${utcStamp(new Date())}`,
      `DTSTART;TZID=${TZ}:${stamp(start)}`,
      `DTEND;TZID=${TZ}:${stamp(end)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${s.days.map((d) => BYDAY[d]).join(',')}`,
      ...skip.map((h) => `EXDATE;TZID=${TZ}:${h.replace(/-/g, '')}T${s.start.replace(':', '')}00`),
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

export function eventIcs(opts: { id: string; title: string; start: Date; minutes: number; description?: string; location?: string }): string {
  const end = new Date(opts.start.getTime() + opts.minutes * 60_000)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Daily Dial//EN',
    ...VTIMEZONE,
    'BEGIN:VEVENT',
    `UID:${opts.id}@daily-dial`,
    `DTSTAMP:${utcStamp(new Date())}`,
    `DTSTART;TZID=${TZ}:${stamp(opts.start)}`,
    `DTEND;TZID=${TZ}:${stamp(end)}`,
    `SUMMARY:${esc(opts.title)}`,
    `DESCRIPTION:${esc(opts.description ?? '')}`,
    ...(opts.location ? [`LOCATION:${esc(opts.location)}`] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(opts.title)}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n') + '\r\n'
}

/** Minutes blocked in the calendar for a meeting with a clinic. */
export const MEETING_MINUTES = 30

/** The calendar file for a clinic's meeting, in Spain's time, with a reminder 15 minutes before. Null without a meeting time. */
export function meetingIcs(c: Contact): { filename: string; content: string } | null {
  if (c.stage !== 'demo' || !c.followUpAt) return null
  const slug = c.company.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'clinic'
  return {
    filename: `meeting-${slug}-${dayKey(c.followUpAt)}.ics`,
    content: eventIcs({
      id: `meeting-${c.id}-${c.followUpAt}`,
      title: `Meeting: ${c.company}`,
      start: new Date(c.followUpAt),
      minutes: MEETING_MINUTES,
      location: formatPhone(c.phone),
      description: [c.person, formatPhone(c.phone), c.followUpNote, c.loomUrl && `Loom: ${c.loomUrl}`].filter(Boolean).join('\n'),
    }),
  }
}

export function download(filename: string, content: string, type = 'text/calendar') {
  const blob = new Blob([content], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

/** Next session start from now, if any slots exist. Holidays are skipped. */
export function nextSession(slots: SessionSlot[], now = new Date(), holidays: string[] = []): { start: Date; end: Date; slot: SessionSlot } | null {
  let best: { start: Date; end: Date; slot: SessionSlot } | null = null
  for (const slot of slots) {
    for (let i = 0; i < 21; i++) {
      const d = addDays(now, i)
      if (!slot.days.includes(weekday(d)) || holidays.includes(dayKey(d))) continue
      const start = atTime(d, slot.start)
      const end = new Date(start.getTime() + slot.minutes * 60_000)
      if (end <= now) continue
      if (!best || start < best.start) best = { start, end, slot }
      break
    }
  }
  return best
}
