import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight } from 'lucide-react'
import { db } from '../db'
import { dayKey, fmtWhen } from '../lib/dates'
import { PIPELINE, dealValue, eur, nextStep, summarizePipeline, type PipeStage } from '../lib/pipeline'
import { nextCallNo } from '../lib/queue'
import type { Contact } from '../types'
import { Card, PageHeader, cx, go, useNow, useSettings } from '../components/ui'

/** Deals by stage, with counts and € a month per stage. Tap a contact to open it and move it on. */
export default function Pipeline() {
  const now = useNow(60_000)
  const settings = useSettings()
  // Only contacts that ever got past a cold call can be in the pipeline; the stage index keeps this light.
  const contacts = useLiveQuery(
    () => db.contacts.where('stage').anyOf(['talked', 'interested', 'test', 'loom', 'demo', 'proposal', 'won', 'lost', 'dnc', 'invalid']).toArray(),
    [],
  )
  // Called with no answer yet: the next call is planned, the deal is not open.
  const trying = useLiveQuery(
    () => db.contacts.where('stage').equals('attempted').toArray().then((l) => l.filter((c) => !c.deleted).sort((a, b) => (a.retryAt ?? '~').localeCompare(b.retryAt ?? '~'))),
    [],
  )
  const fresh = useLiveQuery(() => db.contacts.where('stage').equals('new').count(), [])
  const paused = useLiveQuery(() => db.contacts.where('stage').equals('paused').count(), [])

  if (!contacts) return <PageHeader title="Pipeline" />
  const sum = summarizePipeline(contacts, settings)
  const won = sum.stages.won

  return (
    <>
      <PageHeader title="Pipeline" subtitle={`${sum.open.count} open · ${eur(sum.open.value)} a month`} />
      <div className="space-y-4 px-4 pb-6">
        <Card className="grid grid-cols-2 gap-x-4 gap-y-3 p-4">
          <Stat label="Open deals" value={String(sum.open.count)} sub={`${eur(sum.open.value)} a month if all sign`} />
          <Stat label="Clients" value={String(won.contacts.length)} sub={`${eur(won.value)} a month`} />
        </Card>

        <ol className="space-y-3" aria-label="Stages">
          <Stage
            stage="attempted"
            label="Trying to reach"
            hint="No answer or reception only: the next call is planned"
            contacts={trying ?? []}
            now={now}
            stepOf={(c) => `Call ${nextCallNo(c)} of ${settings.maxAttempts}${c.retryAt ? ` · ${fmtWhen(c.retryAt, now)}` : ''}`}
          />
          {PIPELINE.map((p) => (
            <Stage key={p.stage} stage={p.stage} label={p.label} hint={p.hint} contacts={sum.stages[p.stage].contacts} value={sum.stages[p.stage].value} now={now} dealOf={(c) => dealValue(c, settings)} />
          ))}
        </ol>

        <Card className="p-4">
          <h2 className="text-sm font-semibold">Out of the pipeline</h2>
          <ul className="mt-1 grid grid-cols-2 gap-x-6 text-sm">
            {(
              [
                ['new', 'Not called yet', fresh ?? 0],
                ['paused', 'Paused', paused ?? 0],
                ['lost', 'Lost', sum.lost],
                ['dnc', 'Do not call', sum.dnc],
                ['invalid', 'Wrong number', sum.invalid],
              ] as const
            ).map(([stage, l, n]) => (
              <li key={stage}>
                <button onClick={() => go(`contacts/${stage}`)} className="flex min-h-11 w-full items-center justify-between gap-2 text-left hover:underline">
                  <span className="text-slate-600 dark:text-slate-400">{l}</span>
                  <span className="font-medium tabular-nums">{n.toLocaleString('en-GB')}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <p className="px-1 text-xs text-slate-500">
          Each deal counts {eur(settings.dealValue)} a month unless the contact has its own value (change it on the contact's page, or the default in Settings). A promised call-back counts as Interested.
        </p>
      </div>
    </>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-slate-500">{sub}</div>
    </div>
  )
}

function Stage({
  stage,
  label,
  hint,
  contacts,
  value = 0,
  now,
  dealOf,
  stepOf = (c) => nextStep(c, now),
}: {
  stage: PipeStage | 'attempted'
  label: string
  hint: string
  contacts: Contact[]
  value?: number
  now: Date
  /** Missing on stages that are not deals. */
  dealOf?: (c: Contact) => number
  stepOf?: (c: Contact) => string
}) {
  const [all, setAll] = useState(false)
  const shown = all ? contacts : contacts.slice(0, 10)
  const id = `stage-${stage}`
  return (
    <li>
      <Card>
        <div className="flex items-baseline justify-between gap-3 px-4 pb-2 pt-3">
          <h2 id={id} className="font-semibold">
            {label} <span className="font-normal text-slate-500">· {contacts.length}</span>
          </h2>
          <span className="text-sm font-medium tabular-nums">{contacts.length && dealOf ? `${eur(value)} a month` : ''}</span>
        </div>
        {contacts.length === 0 ? (
          <p className="px-4 pb-3 text-sm text-slate-500">{hint}.</p>
        ) : (
          <ul aria-labelledby={id} className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {shown.map((c) => {
              const step = stepOf(c)
              // Late: the planned day is over (Spain's days).
              const late = !!c.followUpAt && stage !== 'won' && dayKey(c.followUpAt) < dayKey(now)
              return (
                <li key={c.id}>
                  <button onClick={() => go(`contact/${c.id}`)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.company}</span>
                      <span className={cx('block truncate text-sm', late ? 'font-medium text-red-700 dark:text-red-400' : 'text-slate-500 dark:text-slate-400')}>
                        {[step, c.person].filter(Boolean).join(' · ')}
                        {late ? ' · late' : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm tabular-nums text-slate-600 dark:text-slate-300">{dealOf ? eur(dealOf(c)) : ''}</span>
                    <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden />
                  </button>
                </li>
              )
            })}
            {contacts.length > shown.length && (
              <li>
                <button onClick={() => setAll(true)} className="w-full px-4 py-3 text-left text-sm font-medium text-slate-600 dark:text-slate-400">
                  Show all {contacts.length}
                </button>
              </li>
            )}
          </ul>
        )}
      </Card>
    </li>
  )
}
