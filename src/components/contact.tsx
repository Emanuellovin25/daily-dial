import { useState } from 'react'
import { ChevronRight, Phone, Star } from 'lucide-react'
import { NEEDS_DATE, OUTCOME_LABEL, STAGE_LABEL, type Contact, type Outcome, type Stage } from '../types'
import { addBusinessDays, addDays, atTime, fmtWhen, toLocalInput } from '../lib/dates'
import { openStatus } from '../lib/hours'
import { formatPhone } from '../lib/phone'
import { Badge, Button, Field, Sheet, cx, go, inputCls, type Tone } from './ui'
import type { QueueKind } from '../lib/queue'

export const STAGE_TONE: Record<Stage, Tone> = {
  new: 'blue',
  attempted: 'slate',
  talked: 'amber',
  interested: 'violet',
  demo: 'green',
  won: 'green',
  lost: 'slate',
  dnc: 'red',
  invalid: 'red',
}

export function OpenBadge({ hours, now }: { hours?: string; now: Date }) {
  const s = openStatus(hours, now)
  if (s.state === 'unknown') return null
  return <Badge tone={s.state === 'open' ? 'green' : 'slate'}>{s.label}</Badge>
}

export function ContactRow({ c, kind, now }: { c: Contact; kind?: QueueKind; now: Date }) {
  const overdue = c.followUpAt && new Date(c.followUpAt) < now
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <button onClick={() => go(`contact/${c.id}`)} className="min-w-0 flex-1 text-left">
        <div className="truncate font-medium">{c.company}</div>
        <div className="mt-0.5 truncate text-sm text-slate-500 dark:text-slate-400">
          {[c.person, c.area].filter(Boolean).join(' · ') || formatPhone(c.phone)}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {kind === 'followup' && c.followUpAt && (
            <Badge tone={overdue ? 'red' : 'amber'}>Follow-up {fmtWhen(c.followUpAt, now)}</Badge>
          )}
          {kind === 'retry' && <Badge>Try {c.attempts + 1}</Badge>}
          {kind !== 'new' && c.stage !== 'new' && c.stage !== 'attempted' && <Badge tone={STAGE_TONE[c.stage]}>{STAGE_LABEL[c.stage]}</Badge>}
          {c.tier && <Badge tone="violet">{c.tier}</Badge>}
          <OpenBadge hours={c.hours} now={now} />
        </div>
      </button>
      <a
        href={`tel:${c.phone}`}
        aria-label={`Call ${c.company}`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300"
      >
        <Phone size={18} />
      </a>
      <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden />
    </div>
  )
}

export function ContactFacts({ c, now }: { c: Contact; now: Date }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {c.tier && <Badge tone="violet">{c.tier}</Badge>}
      {c.rating !== undefined && (
        <Badge>
          <Star size={12} aria-hidden /> {c.rating}
          {c.reviews !== undefined && ` · ${c.reviews} reviews`}
        </Badge>
      )}
      {c.rating === undefined && c.reviews !== undefined && <Badge>{c.reviews} reviews</Badge>}
      <OpenBadge hours={c.hours} now={now} />
      {c.attempts > 0 && <Badge>{c.attempts} call{c.attempts === 1 ? '' : 's'} so far</Badge>}
    </div>
  )
}

const ORDER: Outcome[] = ['no_answer', 'busy', 'gatekeeper', 'callback', 'interested', 'demo', 'not_interested', 'dnc', 'wrong_number']

const OUTCOME_STYLE: Partial<Record<Outcome, string>> = {
  interested: 'ring-violet-300 dark:ring-violet-800',
  demo: 'ring-emerald-400 dark:ring-emerald-700',
  not_interested: 'text-slate-600 dark:text-slate-400',
  dnc: 'text-red-700 dark:text-red-400',
  wrong_number: 'text-red-700 dark:text-red-400',
}

function nextWorkDayLabel(now: Date) {
  const d = addBusinessDays(now, 1)
  return d.getDate() === addDays(now, 1).getDate() ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'long' })
}

export function presetDates(now: Date, defaultTime: string) {
  const later = new Date(now.getTime() + 2 * 3600_000)
  later.setMinutes(Math.ceil(later.getMinutes() / 15) * 15, 0, 0)
  return [
    { label: 'In 2 hours', at: later },
    { label: nextWorkDayLabel(now), at: atTime(addBusinessDays(now, 1), defaultTime) },
    { label: 'In 3 days', at: atTime(addBusinessDays(now, 3), defaultTime) },
    { label: 'Next week', at: atTime(addDays(now, 7), defaultTime) },
    { label: 'In 2 weeks', at: atTime(addDays(now, 14), defaultTime) },
    { label: 'In a month', at: atTime(addDays(now, 30), defaultTime) },
  ]
}

/** Outcome buttons. Outcomes that need a date open a sheet; the rest save in one tap. */
export function OutcomePanel({
  onSave,
  defaultTime,
  note,
  setNote,
}: {
  onSave: (o: Outcome, opts: { followUpAt?: string; note?: string }) => void
  defaultTime: string
  note: string
  setNote: (s: string) => void
}) {
  const [pending, setPending] = useState<Outcome | null>(null)
  const now = new Date()
  const presets = presetDates(now, defaultTime)
  const [when, setWhen] = useState(toLocalInput(presets[1].at))

  const pick = (o: Outcome) => {
    if (NEEDS_DATE.includes(o)) {
      setWhen(toLocalInput(o === 'demo' ? presets[2].at : presets[1].at))
      setPending(o)
    } else onSave(o, { note: note.trim() || undefined })
  }

  return (
    <>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="Quick note (optional): who you spoke to, what they said…"
        aria-label="Call note"
        className={cx(inputCls, 'resize-none')}
      />
      <div className="mt-3 grid grid-cols-3 gap-2">
        {ORDER.map((o) => (
          <button
            key={o}
            onClick={() => pick(o)}
            className={cx(
              'min-h-12 rounded-xl bg-white px-2 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50 active:scale-[.98] dark:bg-slate-900 dark:ring-slate-700 dark:hover:bg-slate-800',
              OUTCOME_STYLE[o],
            )}
          >
            {OUTCOME_LABEL[o]}
          </button>
        ))}
      </div>
      <Sheet open={!!pending} onClose={() => setPending(null)} title={pending === 'demo' ? 'When is the demo?' : `${pending ? OUTCOME_LABEL[pending] : ''}: when to call again?`}>
        <div className="grid grid-cols-3 gap-2">
          {presets.map((p) => (
            <button
              key={p.label}
              onClick={() => setWhen(toLocalInput(p.at))}
              className={cx(
                'rounded-xl px-2 py-2.5 text-sm font-medium ring-1',
                when === toLocalInput(p.at)
                  ? 'bg-emerald-600 text-white ring-emerald-600'
                  : 'ring-slate-300 hover:bg-slate-50 dark:ring-slate-700 dark:hover:bg-slate-800',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-4 space-y-3">
          <Field label="Date and time">
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Note">
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className={cx(inputCls, 'resize-none')} placeholder="What to say next time" />
          </Field>
          <Button
            className="w-full"
            size="lg"
            variant="call"
            onClick={() => {
              const o = pending!
              setPending(null)
              onSave(o, { followUpAt: new Date(when).toISOString(), note: note.trim() || undefined })
            }}
          >
            Save
          </Button>
        </div>
      </Sheet>
    </>
  )
}
