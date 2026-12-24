import { useEffect, useState } from 'react'
import { CalendarPlus, Check, X } from 'lucide-react'
import { updateContact } from '../db'
import { fmtWhen } from '../lib/dates'
import { download, meetingIcs } from '../lib/ics'
import { MOVE_LABEL, PIPELINE, dealValue, defaultDeal, eur, moveStage, parseValue, pipeStage, proposalLater, type Move, type PipeStage } from '../lib/pipeline'
import type { Contact, Outcome, Settings } from '../types'
import { Button, Card, cx, inputCls, useToast } from './ui'

/** Saves a change to a clinic and offers to undo it. By default undo puts the clinic back as it was. */
export function useStageChange() {
  const toast = useToast()
  return async (c: Contact, change: (cur: Contact) => Contact, msg: (after: Contact) => string, undo?: (before: Contact) => void) => {
    let before: Contact | undefined
    const after = await updateContact(c.id, (cur) => {
      before = cur
      return change(cur)
    })
    if (after && before) {
      const b = before
      toast(msg(after), { label: 'Undo', run: () => (undo ? undo(b) : updateContact(c.id, () => b)) })
    }
    return after && before ? { before, after } : null
  }
}

/** Downloads the meeting as a calendar file. */
export function AddToCalendar({ c, variant = 'secondary', className }: { c: Contact; variant?: 'primary' | 'secondary'; className?: string }) {
  const file = meetingIcs(c)
  if (!file) return null
  return (
    <Button size="sm" variant={variant} className={className} onClick={() => download(file.filename, file.content)}>
      <CalendarPlus size={16} aria-hidden /> Add to calendar
    </Button>
  )
}

/** Shown right after "Meeting set" is saved: the meeting and its calendar file, one tap away. */
export function MeetingSaved({ c, now, onClose }: { c: Contact; now: Date; onClose: () => void }) {
  if (c.stage !== 'demo' || !c.followUpAt) return null
  return (
    <div role="status" className="rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:ring-emerald-900">
      <div className="flex items-start gap-3">
        <Check size={18} className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-medium">Meeting with {c.company}</div>
          <div className="text-slate-600 dark:text-slate-300">{fmtWhen(c.followUpAt, now)}, Spain's time</div>
        </div>
        <button aria-label="Close" onClick={onClose} className="-m-1 shrink-0 rounded-lg p-2 text-slate-500 hover:bg-emerald-100 dark:hover:bg-emerald-900">
          <X size={18} aria-hidden />
        </button>
      </div>
      <AddToCalendar c={c} variant="primary" className="mt-2 ml-[30px]" />
    </div>
  )
}

const TIP: Partial<Record<PipeStage, string>> = {
  demo: 'Ask how many treatment plans they present a month, how many are accepted and what one is worth on average. Ask for totals only, never for lists of patients.',
  proposal: 'The pilot: one location, one treatment, 30 days, with one measure agreed beforehand.',
}

/** The next steps after a meeting or a proposal. `onMoved` runs after the change is saved; `undoTo` replaces the default undo. */
export function StageSteps({
  c,
  settings,
  onMoved,
  undoTo,
}: {
  c: Contact
  settings: Settings
  onMoved?: (before: Contact, after: Contact) => void
  undoTo?: (before: Contact) => void
}) {
  const change = useStageChange()
  const p = pipeStage(c)
  if (p !== 'demo' && p !== 'proposal') return null
  const move = async (to: Move) => {
    const r = await change(c, (cur) => moveStage(cur, to, settings), (a) => `${c.company}: ${MOVE_LABEL[to]}${a.followUpAt ? ` · follow up ${fmtWhen(a.followUpAt)}` : ''}`, undoTo)
    if (r) onMoved?.(r.before, r.after)
  }
  const later = async () => {
    const r = await change(c, (cur) => proposalLater(cur, settings), (a) => `${c.company}: follow up ${fmtWhen(a.followUpAt!)}`, undoTo)
    if (r) onMoved?.(r.before, r.after)
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600 dark:text-slate-300">{TIP[p]}</p>
      <div className="flex flex-wrap gap-2">
        {p === 'demo' ? (
          <Button size="sm" onClick={() => move('proposal')}>
            Wants the proposal
          </Button>
        ) : (
          <>
            <Button size="sm" onClick={() => move('won')}>
              Became a client
            </Button>
            <Button size="sm" variant="secondary" onClick={later}>
              Follow up in 2 days
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" onClick={() => move('lost')}>
          Didn't sign
        </Button>
      </div>
    </div>
  )
}

/** The value of the deal, € a month. Empty means the default from Settings. */
export function ValueField({ c, settings }: { c: Contact; settings: Settings }) {
  const [v, setV] = useState(c.value === undefined ? '' : String(c.value))
  const [err, setErr] = useState('')
  useEffect(() => setV(c.value === undefined ? '' : String(c.value)), [c.id, c.value])
  const id = `value-${c.id}`
  const commit = () => {
    const n = parseValue(v)
    if (n === null) return setErr('Write a sum in euros, like 2497.')
    setErr('')
    if (n !== c.value) updateContact(c.id, (cur) => ({ ...cur, value: n }))
  }
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          Value, € a month
        </label>
        <input
          id={id}
          inputMode="numeric"
          value={v}
          onChange={(e) => {
            setV(e.target.value)
            setErr('')
          }}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
          placeholder={String(defaultDeal(c.kind, settings))}
          aria-invalid={!!err || undefined}
          aria-describedby={`${id}-hint`}
          className={cx(inputCls, 'w-32! text-right tabular-nums')}
        />
      </div>
      <p id={`${id}-hint`} className={cx('mt-1 text-right text-xs', err ? 'font-medium text-red-700 dark:text-red-400' : 'text-slate-500')} role={err ? 'alert' : undefined}>
        {err || (c.value === undefined ? `Empty: the default, ${eur(defaultDeal(c.kind, settings))}` : `Default in Settings: ${eur(defaultDeal(c.kind, settings))}`)}
      </p>
    </div>
  )
}

/**
 * Where the clinic is in the pipeline, with a tap to move it. Test and Meeting come from a call
 * (consent, or a day and time), so those two open the call result's form instead.
 */
export function PipelineCard({ c, settings, now, onRequest }: { c: Contact; settings: Settings; now: Date; onRequest: (o: Outcome) => void }) {
  const change = useStageChange()
  const at = pipeStage(c)
  const idx = PIPELINE.findIndex((p) => p.stage === at)
  const closed = c.stage === 'dnc' || c.stage === 'invalid'
  const go = (to: PipeStage) => {
    if (to === 'test') return onRequest('test')
    if (to === 'demo') return onRequest('demo')
    change(c, (cur) => moveStage(cur, to, settings), (a) => `${c.company}: ${MOVE_LABEL[to]}${a.followUpAt ? ` · follow up ${fmtWhen(a.followUpAt)}` : ''}`)
  }
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pipeline</h2>
        {at && <span className="text-sm font-semibold tabular-nums">{eur(dealValue(c, settings))} a month</span>}
      </div>
      {closed ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">{c.stage === 'dnc' ? 'Asked not to be called. The number stays blocked.' : 'Wrong number. Fix it, or erase the contact.'}</p>
      ) : (
        <ol className="grid grid-cols-3 gap-1 sm:grid-cols-6" aria-label="Pipeline stage">
          {PIPELINE.map((p, i) => {
            const now_ = i === idx
            const cls = cx(
              'flex min-h-11 w-full items-center justify-center rounded-lg px-1 py-1.5 text-center text-[13px] font-medium leading-tight',
              now_
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : i < idx
                  ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200 dark:bg-emerald-950 dark:text-emerald-200 dark:hover:bg-emerald-900'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
            )
            return (
              <li key={p.stage}>
                {now_ ? (
                  <span aria-current="step" className={cls}>
                    {p.label}
                  </span>
                ) : (
                  <button type="button" onClick={() => go(p.stage)} className={cls} title={p.hint} aria-label={`Move to ${p.label}`}>
                    {p.label}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {!at && !closed && (
        <p className="text-sm text-slate-500">
          {c.stage === 'lost' ? "Was in talks and didn't sign." : 'Not in the pipeline yet. It enters with a call-back, the test or a meeting.'}
        </p>
      )}
      {at === 'demo' && c.followUpAt && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            Meeting <span className="font-semibold">{fmtWhen(c.followUpAt, now)}</span>, Spain's time
          </p>
          <AddToCalendar c={c} />
        </div>
      )}
      <StageSteps c={c} settings={settings} />
      {at && <ValueField c={c} settings={settings} />}
    </Card>
  )
}
