import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ExternalLink, MapPin, Phone, SkipForward, X } from 'lucide-react'
import { db, saveOne } from '../db'
import { addMoreToPlan, ensurePlan, loadToday, logCall, undoCall } from '../lib/actions'
import { fmtWhen, iso, uid } from '../lib/dates'
import { todayHours } from '../lib/hours'
import { nextSession } from '../lib/ics'
import { formatPhone } from '../lib/phone'
import { sessionOrder, type QueueKind } from '../lib/queue'
import { CONNECTED, OUTCOME_LABEL, type Call, type Outcome } from '../types'
import { Badge, Button, Card, cx, go, useNow, useSettings, useToast } from '../components/ui'
import { ContactFacts, OutcomePanel } from '../components/contact'

const KIND_LABEL: Record<QueueKind, string> = { followup: 'Follow-up', retry: 'Second try', new: 'New' }

export default function Session() {
  const settings = useSettings()
  const toast = useToast()
  const now = useNow(1000)
  const [sessionId] = useState(uid)
  const startedAt = useRef(new Date())
  const [order, setOrder] = useState<{ id: string; kind: QueueKind }[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [note, setNote] = useState('')
  const [ended, setEnded] = useState(false)
  const [showScript, setShowScript] = useState(false)

  const build = async () => {
    await ensurePlan(new Date())
    const data = await loadToday(new Date())
    return sessionOrder(data?.queue ?? [], new Date()).map((q) => ({ id: q.contact.id, kind: q.kind }))
  }

  useEffect(() => {
    saveOne('sessions', { id: sessionId, updatedAt: iso(), startedAt: startedAt.current.toISOString(), calls: 0 })
    build().then(setOrder)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const current = order?.[idx]
  const contact = useLiveQuery(() => (current ? db.contacts.get(current.id) : undefined), [current?.id])
  const history = useLiveQuery(
    () => (current ? db.calls.where('contactId').equals(current.id).reverse().sortBy('at') : ([] as Call[])),
    [current?.id],
  )
  const lists = useLiveQuery(() => db.lists.toArray(), [])
  const sessionCalls = useLiveQuery(
    () =>
      db.calls
        .where('at')
        .aboveOrEqual(startedAt.current.toISOString())
        .filter((c) => c.sessionId === sessionId && !c.deleted)
        .toArray(),
    [sessionId],
  )

  const slot = useMemo(() => nextSession(settings.slots, startedAt.current), [settings.slots])
  const plannedMin = slot && slot.start <= startedAt.current ? Math.round((slot.end.getTime() - startedAt.current.getTime()) / 60000) : 60
  const elapsed = Math.floor((now.getTime() - startedAt.current.getTime()) / 1000)
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0')
  const ss = String(elapsed % 60).padStart(2, '0')

  const finish = async () => {
    const s = await db.sessions.get(sessionId)
    if (s) await saveOne('sessions', { ...s, endedAt: iso() })
    setEnded(true)
  }

  const save = async (outcome: Outcome, opts: { followUpAt?: string; note?: string }) => {
    if (!contact) return
    const undo = await logCall(contact, outcome, { ...opts, sessionId })
    setNote('')
    const at = idx
    toast(`${OUTCOME_LABEL[outcome]}${opts.followUpAt ? ` · ${fmtWhen(opts.followUpAt)}` : ''}`, {
      label: 'Undo',
      run: async () => {
        await undoCall(undo, sessionId)
        setEnded(false)
        setIdx(at)
      },
    })
    next()
  }

  const next = () => {
    setShowScript(false)
    if (order && idx + 1 >= order.length) finish()
    else setIdx((i) => i + 1)
  }

  const skip = () => {
    if (!order || !current) return
    if (idx + 1 >= order.length) return toast('That was the last one')
    setNote('')
    setOrder([...order.slice(0, idx), ...order.slice(idx + 1), current])
  }

  if (ended || (order && order.length === 0)) {
    const calls = sessionCalls ?? []
    const connected = calls.filter((c) => CONNECTED.includes(c.outcome)).length
    const demos = calls.filter((c) => c.outcome === 'demo').length
    return (
      <div className="pt-safe mx-auto max-w-lg px-4 py-8">
        <h1 className="text-2xl font-semibold">{calls.length ? 'Session done' : 'Nothing left to call'}</h1>
        <p className="mt-1 text-slate-500">{mm}:{ss} on the phone</p>
        <div className="mt-6 grid grid-cols-3 gap-3">
          {[
            ['Calls', calls.length],
            ['Answered', connected],
            ['Want demo', demos],
          ].map(([l, v]) => (
            <Card key={l} className="p-4 text-center">
              <div className="text-3xl font-semibold">{v}</div>
              <div className="text-sm text-slate-500">{l}</div>
            </Card>
          ))}
        </div>
        <div className="mt-6 space-y-3">
          <Button
            variant="secondary"
            className="w-full"
            onClick={async () => {
              await addMoreToPlan(10)
              const o = await build()
              setOrder(o)
              setIdx(0)
              setEnded(false)
              if (!o.length) toast('No new contacts left in the selected lists')
            }}
          >
            Keep going: add 10 more
          </Button>
          <Button className="w-full" onClick={() => go('')}>
            Back to Today
          </Button>
        </div>
      </div>
    )
  }

  if (!order || !contact) return <div className="p-8 text-center text-slate-500">Loading…</div>

  const listNames = (lists ?? []).filter((l) => contact.listIds.includes(l.id))
  const script = listNames.find((l) => l.script)?.script || settings.opener
  const hoursToday = todayHours(contact.hours, now)

  return (
    <div className="pt-safe mx-auto flex min-h-dvh max-w-lg flex-col">
      <div className="flex items-center gap-3 px-4 py-3">
        <button aria-label="End session" onClick={finish} className="-ml-2 rounded-lg p-2 hover:bg-slate-200 dark:hover:bg-slate-800">
          <X size={22} />
        </button>
        <div className="flex-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${(idx / order.length) * 100}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-xs text-slate-500">
            <span>
              {idx + 1} of {order.length} · {sessionCalls?.length ?? 0} calls
            </span>
            <span className={cx(elapsed / 60 > plannedMin && 'text-emerald-600')}>
              {mm}:{ss} / {plannedMin}:00
            </span>
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-3 px-4 pb-4">
        <Card className="p-4">
          <div className="flex items-start justify-between gap-2">
            <Badge tone={current!.kind === 'followup' ? 'amber' : current!.kind === 'retry' ? 'slate' : 'blue'}>
              {KIND_LABEL[current!.kind]}
              {current!.kind === 'followup' && contact.followUpAt && ` · ${fmtWhen(contact.followUpAt, now)}`}
            </Badge>
            <span className="truncate text-xs text-slate-500">{listNames.map((l) => l.name).join(', ')}</span>
          </div>
          <h1 className="mt-2 text-xl font-semibold leading-tight">{contact.company}</h1>
          {contact.person && <div className="mt-0.5 text-slate-600 dark:text-slate-300">{contact.person}</div>}
          <div className="mt-1 flex items-center gap-1 text-sm text-slate-500">
            {contact.area && (
              <>
                <MapPin size={14} aria-hidden /> {contact.area}
              </>
            )}
            {hoursToday && <span className="ml-1">· today {hoursToday}</span>}
          </div>
          <div className="mt-3">
            <ContactFacts c={contact} now={now} />
          </div>
          {contact.followUpNote && (
            <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{contact.followUpNote}</p>
          )}
          {history && history.filter((h) => !h.deleted).length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-400">
              {history
                .filter((h) => !h.deleted)
                .slice(0, 3)
                .map((h) => (
                  <li key={h.id}>
                    <span className="font-medium">{fmtWhen(h.at, now)}</span> · {OUTCOME_LABEL[h.outcome]}
                    {h.note && ` · ${h.note}`}
                  </li>
                ))}
            </ul>
          )}
          {contact.website && (
            <a href={contact.website} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-sky-700 dark:text-sky-400">
              <ExternalLink size={14} aria-hidden /> {new URL(contact.website).hostname.replace(/^www\./, '')}
            </a>
          )}
        </Card>

        {script && (
          <Card className="p-4">
            <button onClick={() => setShowScript(!showScript)} className="text-sm font-medium text-slate-600 dark:text-slate-300">
              {showScript ? 'Hide script' : 'Show script'}
            </button>
            {showScript && <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed">{script}</p>}
          </Card>
        )}

        <div className="flex gap-2">
          <a
            href={`tel:${contact.phone}`}
            className="flex h-16 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-semibold text-white hover:bg-emerald-700 active:bg-emerald-800"
          >
            <Phone size={22} aria-hidden /> {formatPhone(contact.phone)}
          </a>
          <button
            onClick={skip}
            aria-label="Skip for now"
            title="Skip for now"
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white ring-1 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-700"
          >
            <SkipForward size={22} />
          </button>
        </div>

        <div className="pt-1">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">How did it go?</div>
          <OutcomePanel onSave={save} defaultTime={settings.slots[0]?.start ?? '10:00'} note={note} setNote={setNote} />
        </div>
      </div>
    </div>
  )
}
