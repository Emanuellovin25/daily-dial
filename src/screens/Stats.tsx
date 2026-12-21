import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Flame } from 'lucide-react'
import { db } from '../db'
import { addDays, dayKey, startOfDay } from '../lib/dates'
import { calOf } from '../lib/calendar'
import { eur, summarizePipeline } from '../lib/pipeline'
import { perDay, perList, rate, streak, summarize, type DayStat, type Totals } from '../lib/stats'
import { OUTCOME_LABEL, STAGE_LABEL, type Call, type Outcome, type Stage } from '../types'
import { Card, PageHeader, cx, useNow, useSettings } from '../components/ui'

type Period = 'today' | '7' | '30' | 'all'

const PERIODS: { id: Period; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7', label: '7 days' },
  { id: '30', label: '30 days' },
  { id: 'all', label: 'All time' },
]

const SERIES = [
  { key: 'calls', label: 'Calls', color: 'var(--viz-calls)' },
  { key: 'answered', label: 'Answered', color: 'var(--viz-answered)' },
  { key: 'demos', label: 'Wants demo', color: 'var(--viz-demo)' },
] as const

const fmtDate = (key: string, opts: Intl.DateTimeFormatOptions) => new Date(key + 'T12:00').toLocaleDateString('en-GB', opts)

const Swatch = ({ color }: { color: string }) => <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />

export default function Stats() {
  const now = useNow(60_000)
  const settings = useSettings()
  const [period, setPeriod] = useState<Period>('7')

  const calls = useLiveQuery(() => db.calls.toArray().then((c) => c.filter((x) => !x.deleted)), [])
  const pipeline = useLiveQuery(async () => {
    const m = new Map<Stage, number>()
    await db.contacts.each((c) => {
      if (!c.deleted) m.set(c.stage, (m.get(c.stage) ?? 0) + 1)
    })
    return m
  }, [])
  const deals = useLiveQuery(
    () => db.contacts.where('stage').anyOf(['talked', 'interested', 'test', 'loom', 'demo', 'proposal', 'won']).toArray(),
    [],
  )
  const open = deals && summarizePipeline(deals, settings).open
  const lists = useLiveQuery(() => db.lists.toArray().then((l) => l.filter((x) => !x.deleted)), [])

  const since = period === 'all' ? '' : addDays(startOfDay(now), period === 'today' ? 0 : -(Number(period) - 1)).toISOString()
  const inPeriod = (calls ?? []).filter((c) => c.at >= since)

  const listOf = useLiveQuery(async () => {
    const ids = [...new Set(inPeriod.map((c) => c.contactId))]
    const contacts = await db.contacts.bulkGet(ids)
    return new Map(contacts.filter(Boolean).map((c) => [c!.id, c!.listIds]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, calls?.length])

  if (!calls) return <PageHeader title="Stats" />

  const t = summarize(inPeriod)
  const days = streak(calls, settings.dailyTarget, calOf(settings), now)
  const byList = listOf ? perList(inPeriod, (id) => listOf.get(id) ?? []) : new Map<string, Totals>()

  const byOutcome = new Map<Outcome, number>()
  for (const c of inPeriod) byOutcome.set(c.outcome, (byOutcome.get(c.outcome) ?? 0) + 1)

  return (
    <>
      <PageHeader title="Stats" />
      <div className="space-y-4 px-4 pb-6">
        <div className="flex gap-2" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              onClick={() => setPeriod(p.id)}
              aria-pressed={period === p.id}
              className={cx(
                'flex-1 rounded-full py-1.5 text-sm font-medium ring-1',
                period === p.id
                  ? 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900 dark:ring-white'
                  : 'bg-white ring-slate-300 dark:bg-slate-900 dark:ring-slate-700',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

        <Card className="p-4">
          <div className="grid grid-cols-3 gap-2">
            <Big label="Calls" color={SERIES[0].color} value={t.calls} sub={period === 'today' ? `of ${settings.dailyTarget} target` : `${perDayAvg(t.calls, period, calls)} a day`} />
            <Big label="Answered" color={SERIES[1].color} value={t.answered} sub={`${rate(t.answered, t.calls)}% of calls`} />
            <Big label="Wants demo" color={SERIES[2].color} value={t.demos} sub={`${rate(t.demos, t.answered)}% of answered`} />
          </div>
          {t.calls > 0 && (
            <p className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
              {t.demos > 0 ? (
                <>
                  One demo every <span className="font-semibold">{Math.round(t.calls / t.demos)}</span> calls.
                </>
              ) : (
                'No demo yet in this period. Keep dialing.'
              )}
            </p>
          )}
        </Card>

        <div className="grid grid-cols-2 gap-3">
          <Card className="p-4">
            <div className="flex items-center gap-1.5 text-2xl font-semibold">
              <Flame size={22} className={days ? 'text-orange-500' : 'text-slate-400'} aria-hidden /> {days}
            </div>
            <div className="text-sm text-slate-500">day streak at {settings.dailyTarget}+ calls</div>
          </Card>
          <a href="#/pipeline" className="block rounded-2xl bg-white p-4 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-800 dark:hover:bg-slate-800">
            <div className="text-2xl font-semibold tabular-nums">{open?.count ?? 0}</div>
            <div className="text-sm text-slate-500">open deals · {eur(open?.value ?? 0)} a month</div>
          </a>
        </div>

        <DailyChart calls={calls} now={now} target={settings.dailyTarget} />

        {lists && lists.length > 0 && (
          <Card className="p-4">
            <h2 className="text-sm font-semibold">By list</h2>
            <table className="mt-2 w-full table-fixed text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="w-[44%] py-1.5 font-medium">List</th>
                  <th className="py-1.5 pl-2 text-right font-medium">Calls</th>
                  <th className="py-1.5 pl-2 text-right font-medium">Answered</th>
                  <th className="py-1.5 pl-2 text-right font-medium">Demo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {lists.map((l) => {
                  const x = byList.get(l.id) ?? { calls: 0, answered: 0, demos: 0 }
                  return (
                    <tr key={l.id}>
                      <td className="truncate py-2 pr-2" title={l.name}>{l.name}</td>
                      <td className="py-2 text-right tabular-nums">{x.calls}</td>
                      <td className="py-2 text-right tabular-nums">
                        {x.answered} <span className="text-xs text-slate-500">{rate(x.answered, x.calls)}%</span>
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {x.demos} <span className="text-xs text-slate-500">{rate(x.demos, x.answered)}%</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
        )}

        {inPeriod.length > 0 && (
          <Card className="p-4">
            <h2 className="text-sm font-semibold">Outcomes</h2>
            <ul className="mt-3 space-y-1.5">
              {[...byOutcome.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([o, n]) => (
                  <li key={o} className="flex items-center gap-2 text-sm">
                    <span className="w-28 shrink-0">{OUTCOME_LABEL[o]}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-slate-500" style={{ width: `${(n / inPeriod.length) * 100}%` }} />
                    </div>
                    <span className="w-8 text-right tabular-nums">{n}</span>
                  </li>
                ))}
            </ul>
          </Card>
        )}

        {pipeline && (
          <Card className="p-4">
            <h2 className="text-sm font-semibold">Pipeline now</h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
              {(['interested', 'talked', 'test', 'loom', 'demo', 'proposal', 'won', 'attempted', 'paused', 'new', 'lost', 'dnc', 'invalid'] as Stage[]).map((s) => (
                <div key={s} className="flex justify-between">
                  <dt className="text-slate-500">{STAGE_LABEL[s]}</dt>
                  <dd className="font-medium tabular-nums">{(pipeline.get(s) ?? 0).toLocaleString('en-GB')}</dd>
                </div>
              ))}
            </dl>
          </Card>
        )}
      </div>
    </>
  )
}

function perDayAvg(n: number, period: Period, all: Call[]) {
  let days = period === 'all' ? 1 : Number(period)
  if (period === 'all' && all.length) {
    const first = all.reduce((m, c) => (c.at < m ? c.at : m), all[0].at)
    days = Math.max(1, Math.round((Date.now() - new Date(first).getTime()) / 86400_000) + 1)
  }
  return Math.round(n / days)
}

function Big({ label, value, sub, color }: { label: string; value: number; sub: string; color: string }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <Swatch color={color} /> {label}
      </div>
      <div className="mt-1 text-3xl font-semibold tabular-nums">{value.toLocaleString('en-GB')}</div>
      <div className="text-xs text-slate-500">{sub}</div>
    </div>
  )
}

/** Grouped bars per day (calls, answered, wants demo) on one count axis, with a tap/hover readout and a table view. */
function DailyChart({ calls, now, target }: { calls: Call[]; now: Date; target: number }) {
  const data = perDay(calls, 14, now)
  const [sel, setSel] = useState(data.length - 1)
  const [table, setTable] = useState(false)
  const max = Math.max(target, ...data.map((d) => d.calls), 1)
  const d: DayStat = data[sel] ?? data[data.length - 1]
  const todayKey = dayKey(now)

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Last 14 days</h2>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            {SERIES.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <Swatch color={s.color} /> {s.label}
              </span>
            ))}
          </div>
        </div>
        <button onClick={() => setTable(!table)} className="shrink-0 text-xs font-medium text-slate-600 underline underline-offset-2 dark:text-slate-300">
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {table ? (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="py-1.5 font-medium">Day</th>
              <th className="py-1.5 pl-2 text-right font-medium">Calls</th>
              <th className="py-1.5 pl-2 text-right font-medium">Answered</th>
              <th className="py-1.5 pl-2 text-right font-medium">Demo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {[...data].reverse().map((x) => (
              <tr key={x.key}>
                <td className="py-1.5">{fmtDate(x.key, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                <td className="py-1.5 text-right tabular-nums">{x.calls}</td>
                <td className="py-1.5 text-right tabular-nums">{x.answered}</td>
                <td className="py-1.5 text-right tabular-nums">{x.demos}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <p className="mt-3 text-sm tabular-nums" aria-live="polite">
            <span className="font-medium">{d.key === todayKey ? 'Today' : fmtDate(d.key, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
            <span className="text-slate-600 dark:text-slate-300">
              {' '}
              · {d.calls} calls · {d.answered} answered · {d.demos} demo{d.demos === 1 ? '' : 's'}
            </span>
          </p>
          <div className="relative mt-2 h-40">
            <div
              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-400 dark:border-slate-500"
              style={{ bottom: `${(target / max) * 100}%` }}
              aria-hidden
            >
              <span className="absolute -top-4 right-0 text-[10px] text-slate-500">target {target}</span>
            </div>
            <div className="absolute inset-x-0 bottom-0 border-t border-slate-200 dark:border-slate-700" aria-hidden />
            <div className="flex h-full items-end gap-1">
              {data.map((x, i) => (
                <button
                  key={x.key}
                  onMouseEnter={() => setSel(i)}
                  onFocus={() => setSel(i)}
                  onClick={() => setSel(i)}
                  aria-label={`${fmtDate(x.key, { weekday: 'long', day: 'numeric', month: 'long' })}: ${x.calls} calls, ${x.answered} answered, ${x.demos} wants demo`}
                  className={cx('flex h-full flex-1 items-end justify-center gap-[2px] rounded-md px-[1px]', i === sel && 'bg-slate-100 dark:bg-slate-800')}
                >
                  {SERIES.map((s) => {
                    const v = x[s.key]
                    return (
                      <span
                        key={s.key}
                        className="w-full max-w-2 rounded-t-[3px]"
                        style={{ height: v ? `max(${(v / max) * 100}%, 3px)` : 0, background: s.color }}
                      />
                    )
                  })}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-1 flex gap-1 text-center text-[10px] text-slate-500" aria-hidden>
            {data.map((x) => (
              <div key={x.key} className={cx('flex-1', x.key === todayKey && 'font-semibold text-slate-700 dark:text-slate-200')}>
                {fmtDate(x.key, { weekday: 'narrow' })}
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
