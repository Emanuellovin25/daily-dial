import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { CalendarClock, Flame, Play, Plus, Upload } from 'lucide-react'
import { db } from '../db'
import { addMoreToPlan, ensurePlan, loadToday } from '../lib/actions'
import { dayKey, fmtDay, hhmm, startOfDay } from '../lib/dates'
import { nextSession } from '../lib/ics'
import { streak } from '../lib/stats'
import { CONNECTED } from '../types'
import { Button, Card, Empty, PageHeader, ProgressRing, cx, go, useNow, useSettings, useToast } from '../components/ui'
import { ContactRow } from '../components/contact'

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
  const days = streak(recentCalls ?? [], settings.dailyTarget, settings.slots, now)
  const session = nextSession(settings.slots, now)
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
  const retry = queue.filter((q) => q.kind === 'retry')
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
          <ProgressRing value={todayCalls.length} max={settings.dailyTarget} />
          <div className="min-w-0 flex-1">
            <div className="text-lg font-semibold">
              {todayCalls.length >= settings.dailyTarget ? 'Target hit. Nice.' : `${settings.dailyTarget - todayCalls.length} calls to go`}
            </div>
            <div className="text-sm text-slate-500 dark:text-slate-400">
              {todayCalls.length} of {settings.dailyTarget} calls · {connected} answered · {demos} want{demos === 1 ? 's' : ''} a demo
            </div>
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center gap-3">
            <CalendarClock size={20} className="shrink-0 text-slate-500" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              {session ? (
                <>
                  <div className="font-medium">
                    {inSession ? 'Session on now' : minsTo < 60 ? `Session in ${minsTo} min` : `Next session ${session.start.toDateString() === now.toDateString() ? 'today' : session.start.toLocaleDateString('en-GB', { weekday: 'long' })}`}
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
            <Section title="Follow-ups" count={follow.length} items={follow} now={now} hint="Promised call-backs. These come first." />
            <Section title="Second tries" count={retry.length} items={retry} now={now} hint="No answer last time." />
            <Section title="New" count={fresh.length} items={fresh} now={now} />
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
                await addMoreToPlan(10)
                toast('Added up to 10 new contacts')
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

function Section({ title, count, items, now, hint }: { title: string; count: number; items: { contact: import('../types').Contact; kind: import('../lib/queue').QueueKind }[]; now: Date; hint?: string }) {
  const [all, setAll] = useState(false)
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
          <ContactRow key={q.contact.id} c={q.contact} kind={q.kind} now={now} />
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
