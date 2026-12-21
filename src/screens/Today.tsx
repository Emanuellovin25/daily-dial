import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { CalendarClock, Coffee, Flame, Minus, Play, Plus, Upload } from 'lucide-react'
import { db, updateSettings } from '../db'
import { addMoreToPlan, ensurePlan, loadToday } from '../lib/actions'
import { dayKey, fmtDate, fmtDay, half, hhmm, startOfDay } from '../lib/dates'
import { calOf, callDayLabel, isCallDay, isHoliday, nextCallDay } from '../lib/calendar'
import { nextSession } from '../lib/ics'
import { fitNote, tryFitsNow, type Limits } from '../lib/queue'
import { streak } from '../lib/stats'
import { CONNECTED, LOOM_CALLS, type Contact, type Plan, type Settings } from '../types'
import { Button, Card, Empty, PageHeader, ProgressRing, cx, go, useNow, useSettings, useToast } from '../components/ui'
import { ContactRow, PatientTest } from '../components/contact'

export default function Today() {
  const now = useNow()
  const key = dayKey(now)
  const settings = useSettings()
  const toast = useToast()
  const [showDone, setShowDone] = useState(false)

  useEffect(() => {
    ensurePlan(new Date())
  }, [key])

  const data = useLiveQuery(() => loadToday(new Date()), [key])
  const lists = useLiveQuery(() => db.lists.toArray().then((l) => l.filter((x) => !x.deleted)), [])
  const recentCalls = useLiveQuery(
    () => db.calls.where('at').above(new Date(Date.now() - 400 * 86400_000).toISOString()).toArray(),
    [],
  )

  const todayCalls = (recentCalls ?? []).filter((c) => !c.deleted && c.at >= startOfDay(now).toISOString())
  const connected = todayCalls.filter((c) => CONNECTED.includes(c.outcome)).length
  const demos = todayCalls.filter((c) => c.outcome === 'demo').length
  const cal = calOf(settings)
  const days = streak(recentCalls ?? [], settings.dailyTarget, cal, now)
  const session = nextSession(settings.slots, now, settings.holidays)
  const target = data?.limits.total ?? settings.dailyTarget
  const restDay = !isCallDay(now, cal) && !data?.plan.anyway
  const inSession = session && session.start <= now
  const minsTo = session ? Math.round((session.start.getTime() - now.getTime()) / 60000) : 0

  if (lists && lists.length === 0) {
    return (
      <>
        <PageHeader title="Today" subtitle={fmtDay(key)} />
        <Card className="mx-4">
          <Empty title="Start by importing a list">
            <p>CSV or Excel with at least a name and a phone number. Your clinic and contractor files work as they are.</p>
            <Button className="mt-4" onClick={() => go('import')}>
              <Upload size={18} /> Import a list
            </Button>
          </Empty>
        </Card>
      </>
    )
  }

  const queue = data?.queue ?? []
  const follow = queue.filter((q) => q.kind === 'followup')
  const afterLoom = queue.filter((q) => q.kind === 'loom')
  const retry = queue.filter((q) => q.kind === 'retry')
  const retryNow = retry.filter((q) => tryFitsNow(q.contact, now))
  const retryLater = retry.filter((q) => !tryFitsNow(q.contact, now))
  const am = half(now) === 'am'
  const fresh = queue.filter((q) => q.kind === 'new')
  const filter = data?.plan.listFilter ?? null

  const toggleList = async (id: string) => {
    const all = (lists ?? []).map((l) => l.id)
    const cur = filter ?? all
    let next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    if (!next.length) next = all
    await ensurePlan(new Date(), { listFilter: next })
  }

  return (
    <>
      <PageHeader
        title="Today"
        subtitle={fmtDay(key)}
        right={
          <div className="flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" title="Days in a row you hit your target">
            <Flame size={16} className={days > 0 ? 'text-orange-500' : 'text-slate-400'} aria-hidden />
            {days}
            <span className="sr-only">day streak</span>
          </div>
        }
      />
      <div className="space-y-4 px-4 pb-6">
        <Card className="flex items-center gap-4 p-4">
          <ProgressRing value={todayCalls.length} max={target} />
          <div className="min-w-0 flex-1">
            <div className="text-lg font-semibold">
              {restDay && !todayCalls.length ? 'No calls planned today' : todayCalls.length >= target ? 'Target hit. Nice.' : `${target - todayCalls.length} calls to go`}
            </div>
            <div className="text-sm text-slate-500 dark:text-slate-400">
              {todayCalls.length} of {target} calls · {connected} answered · {demos} meeting{demos === 1 ? '' : 's'}
            </div>
          </div>
        </Card>

        {data && restDay && <RestDay now={now} holiday={isHoliday(now, cal)} next={nextCallDay(now, cal, true)} />}
        {data && !restDay && <DayLimits plan={data.plan} limits={data.limits} settings={settings} next={nextCallDay(now, cal, true)} now={now} />}

        <Card className="p-4">
          <div className="flex items-center gap-3">
            <CalendarClock size={20} className="shrink-0 text-slate-500" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              {session ? (
                <>
                  <div className="font-medium">
                    {inSession ? 'Session on now' : minsTo < 60 ? `Session in ${minsTo} min` : `Next session ${dayKey(session.start) === key ? 'today' : fmtDate(session.start, { weekday: 'long' })}`}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {hhmm(session.start)}–{hhmm(session.end)}
                  </div>
                </>
              ) : (
                <button className="font-medium underline" onClick={() => go('settings')}>
                  Set your calling sessions
                </button>
              )}
            </div>
          </div>
          <Button variant="call" size="lg" className="mt-4 w-full" disabled={!queue.length} onClick={() => go('session')}>
            <Play size={18} /> Start calling{queue.length ? ` · ${queue.length}` : ''}
          </Button>
        </Card>

        {lists && lists.length > 1 && (
          <div>
            <div className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">New contacts today from</div>
            <div className="flex flex-wrap gap-2">
              {lists.map((l) => {
                const on = !filter || filter.includes(l.id)
                return (
                  <button
                    key={l.id}
                    onClick={() => toggleList(l.id)}
                    aria-pressed={on}
                    className={cx(
                      'rounded-full px-3 py-1.5 text-sm font-medium ring-1',
                      on
                        ? 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900 dark:ring-white'
                        : 'bg-white text-slate-600 ring-slate-300 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700',
                    )}
                  >
                    {l.name}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {!data ? (
          <Card className="p-6 text-center text-sm text-slate-500">Building today's list…</Card>
        ) : (
          <>
            <Section title="Follow-ups" items={follow} now={now} hint="Promised call-backs. These come first." />
            <Section title="After the Loom" items={afterLoom} now={now} hint={`${LOOM_CALLS} calls, then a pause`} />
            <TestList title="Tests to send" hint="In the evening, as a patient" items={data.tests} settings={settings} now={now} />
            <TestList
              title="Looms to send"
              hint="Two days after the test"
              items={data.looms}
              settings={settings}
              now={now}
              footer={
                data.loomsLater.length > 0 &&
                `${data.loomsLater.length} more ${data.loomsLater.length === 1 ? 'test waits' : 'tests wait'} for the clinic's reply before the Loom.`
              }
            />
            {!data.looms.length && data.loomsLater.length > 0 && (
              <p className="px-1 text-sm text-slate-500">
                {data.loomsLater.length} {data.loomsLater.length === 1 ? 'test waits' : 'tests wait'} for the clinic's reply before the Loom.
              </p>
            )}
            <Section title={`Tries · ${am ? 'morning' : 'afternoon'}`} items={retryNow} now={now} rounds={settings.maxAttempts} hint="No answer yet" />
            <Section title="New" items={fresh} now={now} hint={`Call 1 of ${settings.maxAttempts}`} />
            <Section title={`Tries · ${am ? 'afternoon' : 'morning'}`} items={retryLater} now={now} rounds={settings.maxAttempts} hint={am ? 'After lunch' : 'Meant for the morning'} />
            {!queue.length && (
              <Card>
                <Empty title={todayCalls.length ? 'Queue done for today' : 'Nothing queued'}>
                  {todayCalls.length ? 'Add more if you still have energy.' : 'Turn on a list above or import one.'}
                </Empty>
              </Card>
            )}
            <Button
              variant="secondary"
              className="w-full"
              onClick={async () => {
                const n = await addMoreToPlan(10)
                toast(n ? `Added ${n} new contact${n === 1 ? '' : 's'}` : 'No new contacts left in the selected lists')
              }}
            >
              <Plus size={18} /> Add 10 more
            </Button>
            {data.done.length > 0 && (
              <div>
                <button onClick={() => setShowDone(!showDone)} className="px-1 text-sm font-medium text-slate-500 underline-offset-2 hover:underline">
                  {showDone ? 'Hide' : 'Show'} called today ({data.done.length})
                </button>
                {showDone && (
                  <Card className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                    {data.done.map((c) => (
                      <ContactRow key={c.id} c={c} now={now} />
                    ))}
                  </Card>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}

/** Tests to send, or Looms to send: each one inline, so it can be done right here. */
function TestList({ title, hint, items, settings, now, footer }: { title: string; hint: string; items: Contact[]; settings: Settings; now: Date; footer?: string | false }) {
  if (!items.length) return null
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {title} · {items.length}
        </h2>
        <span className="text-xs text-slate-500">{hint}</span>
      </div>
      <Card className="divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((c) => (
          <div key={c.id} className="p-4">
            <PatientTest c={c} settings={settings} now={now} compact />
          </div>
        ))}
      </Card>
      {footer && <p className="mt-2 px-1 text-sm text-slate-500">{footer}</p>}
    </section>
  )
}

function Section({ title, items, now, hint, rounds }: { title: string; items: { contact: import('../types').Contact; kind: import('../lib/queue').QueueKind }[]; now: Date; hint?: string; rounds?: number }) {
  const [all, setAll] = useState(false)
  const count = items.length
  if (!count) return null
  const shown = all ? items : items.slice(0, 8)
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {title} · {count}
        </h2>
        {hint && <span className="text-xs text-slate-500">{hint}</span>}
      </div>
      <Card className="divide-y divide-slate-100 dark:divide-slate-800">
        {shown.map((q) => (
          <ContactRow key={q.contact.id} c={q.contact} kind={q.kind} now={now} rounds={rounds} />
        ))}
        {items.length > shown.length && (
          <button onClick={() => setAll(true)} className="w-full px-4 py-3 text-left text-sm font-medium text-slate-600 dark:text-slate-400">
            Show all {items.length}
          </button>
        )}
      </Card>
    </section>
  )
}

/** A day with no calling session, or a holiday. Follow-ups promised for today still show below. */
function RestDay({ now, holiday, next }: { now: Date; holiday: boolean; next: Date }) {
  return (
    <Card className="flex gap-3 p-4">
      <Coffee size={20} className="mt-0.5 shrink-0 text-slate-500" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-medium">{holiday ? 'Holiday in Spain' : `No calling session on ${fmtDate(now, { weekday: 'long' })}s`}</div>
        <p className="mt-0.5 text-slate-500 dark:text-slate-400">
          Next calling day: {callDayLabel(next, now)}, {fmtDay(dayKey(next))}. {holiday ? '' : 'A good day to import new lists.'}
        </p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => ensurePlan(new Date(), { anyway: true })}>
          Plan calls for today anyway
        </Button>
      </div>
    </Card>
  )
}

const LIMIT = { total: { step: 10, min: 0, max: 400 }, fresh: { step: 5, min: 0, max: 200 } }

/** Today's calls and new contacts, changeable for today only or for every day. */
function DayLimits({ plan, limits, settings, next, now }: { plan: Plan; limits: Limits; settings: Settings; next: Date; now: Date }) {
  const toast = useToast()
  const [draft, setDraft] = useState<Limits | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const shown = draft ?? limits

  // The draft stays on screen until the rebuilt plan shows the same numbers, so nothing flickers.
  useEffect(() => {
    if (draft && draft.total === limits.total && draft.fresh === limits.fresh) setDraft(null)
  }, [draft, limits.total, limits.fresh])
  useEffect(() => () => clearTimeout(timer.current), [])

  const change = (k: keyof Limits, dir: 1 | -1) => {
    const { step, min, max } = LIMIT[k]
    const val = Math.min(max, Math.max(min, shown[k] + dir * step))
    const nextLimits = { ...shown, [k]: val }
    setDraft(nextLimits)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      ensurePlan(new Date(), {
        total: nextLimits.total === settings.dailyTarget ? null : nextLimits.total,
        fresh: nextLimits.fresh === settings.dailyNew ? null : nextLimits.fresh,
      })
    }, 500)
  }

  const onlyToday = plan.total !== undefined || plan.fresh !== undefined
  const note = fitNote(shown.total, shown.fresh, settings.maxAttempts)

  const keepAlways = async () => {
    await updateSettings({ dailyTarget: shown.total, dailyNew: shown.fresh })
    await ensurePlan(new Date(), { total: null, fresh: null })
    toast(`Every day: ${shown.total} calls, ${shown.fresh} new`)
  }

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Today's limits</h2>
        {onlyToday && <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Only for today</span>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Stepper label="calls" value={shown.total} onLess={() => change('total', -1)} onMore={() => change('total', 1)} />
        <Stepper label="new" value={shown.fresh} onLess={() => change('fresh', -1)} onMore={() => change('fresh', 1)} />
      </div>
      {note && <p className="mt-3 text-sm text-amber-800 dark:text-amber-300">{note}</p>}
      {!!plan.over && (
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
          {plan.over} {plan.over === 1 ? 'try doesn\'t' : 'tries don\'t'} fit today. {plan.over === 1 ? 'It comes' : 'They come'} first {callDayLabel(next, now).toLowerCase() === 'tomorrow' ? 'tomorrow' : `on ${callDayLabel(next, now)}`}.
        </p>
      )}
      {onlyToday && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={keepAlways}>
            Keep for every day
          </Button>
          <Button size="sm" variant="ghost" onClick={() => ensurePlan(new Date(), { total: null, fresh: null })}>
            Back to {settings.dailyTarget} and {settings.dailyNew}
          </Button>
        </div>
      )}
    </Card>
  )
}

function Stepper({ label, value, onLess, onMore }: { label: string; value: number; onLess: () => void; onMore: () => void }) {
  const btn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1 ring-slate-300 hover:bg-slate-50 active:scale-95 dark:ring-slate-700 dark:hover:bg-slate-800'
  return (
    <div className="flex items-center gap-2" role="group" aria-label={`${label[0].toUpperCase()}${label.slice(1)} today`}>
      <button className={btn} onClick={onLess} aria-label={`Fewer ${label} today`}>
        <Minus size={18} aria-hidden />
      </button>
      <div className="min-w-0 flex-1 text-center">
        <output aria-live="polite" className="block text-xl font-semibold tabular-nums">
          {value}
        </output>
        <span className="text-xs text-slate-500">{label}</span>
      </div>
      <button className={btn} onClick={onMore} aria-label={`More ${label} today`}>
        <Plus size={18} aria-hidden />
      </button>
    </div>
  )
}
