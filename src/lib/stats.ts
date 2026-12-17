import { CONNECTED, type Call, type SessionSlot } from '../types'
import { addDays, dayKey } from './dates'

export interface Totals {
  calls: number
  answered: number
  demos: number
}

export interface DayStat extends Totals {
  key: string
}

export const emptyTotals = (): Totals => ({ calls: 0, answered: 0, demos: 0 })

export function addCall(t: Totals, c: Call) {
  t.calls++
  if (CONNECTED.includes(c.outcome)) t.answered++
  if (c.outcome === 'demo') t.demos++
}

export function summarize(calls: Call[]): Totals {
  const t = emptyTotals()
  for (const c of calls) if (!c.deleted) addCall(t, c)
  return t
}

export function perDay(calls: Call[], days: number, now = new Date()): DayStat[] {
  const out: DayStat[] = []
  const byKey = new Map<string, DayStat>()
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(addDays(now, -i))
    const s = { key: k, ...emptyTotals() }
    out.push(s)
    byKey.set(k, s)
  }
  for (const c of calls) {
    if (c.deleted) continue
    const s = byKey.get(dayKey(c.at))
    if (s) addCall(s, c)
  }
  return out
}

/** Totals per list. A contact in two lists counts for both. */
export function perList(calls: Call[], listsOf: (contactId: string) => string[]): Map<string, Totals> {
  const out = new Map<string, Totals>()
  for (const c of calls) {
    if (c.deleted) continue
    for (const l of listsOf(c.contactId)) {
      const t = out.get(l) ?? emptyTotals()
      addCall(t, c)
      out.set(l, t)
    }
  }
  return out
}

export const rate = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0)

/** A working day is one with a session slot; with no slots, Monday–Friday. */
export function isWorkDay(d: Date, slots: SessionSlot[]) {
  if (slots.some((s) => s.days.length)) return slots.some((s) => s.days.includes(d.getDay()))
  return d.getDay() !== 0 && d.getDay() !== 6
}

/** Consecutive working days the target was hit. Today counts once it is hit; an unfinished today does not break it. */
export function streak(calls: Call[], target: number, slots: SessionSlot[], now = new Date()): number {
  const counts = new Map<string, number>()
  for (const c of calls) if (!c.deleted) counts.set(dayKey(c.at), (counts.get(dayKey(c.at)) ?? 0) + 1)
  let n = 0
  for (let i = 0; i < 400; i++) {
    const d = addDays(now, -i)
    if (!isWorkDay(d, slots)) continue
    const hit = (counts.get(dayKey(d)) ?? 0) >= target
    if (hit) n++
    else if (i === 0) continue
    else break
  }
  return n
}
