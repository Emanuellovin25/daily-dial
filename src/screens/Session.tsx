import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, Copy, ExternalLink, MapPin, Phone, SkipForward, X } from 'lucide-react'
import { db, saveOne } from '../db'
import { addMoreToPlan, ensurePlan, logCall, undoCall, type CallDetails, type Undo } from '../lib/actions'
import { fmtWhen, iso } from '../lib/dates'
import { todayHours } from '../lib/hours'
import { nextSession } from '../lib/ics'
import { formatPhone } from '../lib/phone'
import { inRound, nextCallNo, type QueueKind } from '../lib/queue'
import { landsIn, loomLink } from '../lib/pipeline'
import { buildOrder, closeSession, markDialed, openSession, patchSession, refreshAhead, savedSession, type Item } from '../lib/session'
import { SCRIPT_NAME, fillScript, openerFor, scriptText } from '../lib/scripts'
import { CONNECTED, LOOM_CALLS, OUTCOME_LABEL, STAGE_LABEL, type Call, type Contact, type Outcome } from '../types'
import { Badge, Button, Card, cx, go, useNow, useSettings, useToast } from '../components/ui'
import { ContactFacts, FileInfo, MOD, OutcomePanel, STAGE_TONE, finePointer, loomCallNo } from '../components/contact'
import { MeetingSaved, StageSteps } from '../components/pipeline'

const DRAFTS = 'dd-drafts'
const readDrafts = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(DRAFTS) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/** The badge on the contact: where it is in its round, or which follow-up. */
function kindLabel(c: Contact, kind: QueueKind, max: number, now: Date) {
  if (kind === 'loom') return `After the Loom · call ${loomCallNo(c)} of ${LOOM_CALLS}${c.followUpAt ? ` · ${fmtWhen(c.followUpAt, now)}` : ''}`
  if (kind === 'followup') return `Follow-up${c.followUpAt ? ` · ${fmtWhen(c.followUpAt, now)}` : ''}`
  if (c.stage === 'paused') return `Back after a pause · call 1 of ${max}`
  return `${c.stage === 'new' ? 'New · c' : 'C'}all ${nextCallNo(c)} of ${max}`
}

/** `startId`: the contact whose call was tapped on another screen; it comes first. */
export default function Session({ startId }: { startId?: string }) {
  const settings = useSettings()
  const toast = useToast()
  const now = useNow(1000)
  // Goes on with the session the phone closed during a call, if there is one.
  const [resumed] = useState(openSession)
  const sessionId = resumed.sessionId
  const startedAt = useRef(new Date(resumed.startedAt))
  const [order, setOrder] = useState<Item[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [ended, setEnded] = useState(false)
  // Notes typed but not saved yet, per contact. They survive skipping, going back and a reload.
  const [drafts, setDrafts] = useState(readDrafts)
  const [copied, setCopied] = useState('')
  const [back, setBack] = useState(false)
  // The last meeting set in this session, with its calendar file one tap away.
  const [meeting, setMeeting] = useState<Contact | null>(null)
  const lastUndo = useRef<(() => void) | null>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const outcomesRef = useRef<HTMLDivElement>(null)
  const fine = finePointer()

  const build = async (firstId?: string, skipped?: string[]) => {
    await ensurePlan(new Date())
    return buildOrder(firstId, skipped)
  }

  useEffect(() => {
    const start = async () => {
      if (!(await db.sessions.get(sessionId))) await saveOne('sessions', { id: sessionId, updatedAt: iso(), startedAt: startedAt.current.toISOString(), calls: 0 })
      setOrder(await build(startId ?? resumed.currentId, resumed.skipped))
    }
    start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(DRAFTS, JSON.stringify(drafts))
    } catch {
      /* private mode: drafts stay in memory */
    }
  }, [drafts])

  const current = order?.[idx]
  const found = useLiveQuery(() => (current ? db.contacts.get(current.id) : undefined), [current?.id])
  // While the next contact loads, the query still holds the one before: never show or save that one.
  const contact = found?.id === current?.id ? found : undefined
  useEffect(() => {
    if (current) patchSession({ currentId: current.id })
  }, [current?.id])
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

  const note = current ? (drafts[current.id] ?? '') : ''
  const setNote = (s: string) => current && setDrafts((d) => ({ ...d, [current.id]: s }))

  // On a computer, the cursor waits in the note for each new contact.
  useEffect(() => {
    setBack(false)
    // Keep "Copied" when the number was copied on the way here.
    setCopied((x) => (x === contact?.id ? x : ''))
    // Each new clinic starts at the top: name, last note and the Call button.
    window.scrollTo({ top: 0 })
    if (fine && contact) noteRef.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact?.id])

  // On the phone: coming back to the app after tapping Call brings up the results.
  useEffect(() => {
    const vis = () => {
      const d = savedSession()?.dialed
      if (document.visibilityState !== 'visible' || !d || d.id !== contact?.id || Date.now() - new Date(d.at).getTime() < 3000) return
      setBack(true)
      requestAnimationFrame(() => outcomesRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    }
    // Also when the phone closed the app during the call and it opens again here.
    vis()
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [contact?.id])

  const slot = useMemo(() => nextSession(settings.slots, startedAt.current, settings.holidays), [settings.slots, settings.holidays])
  const plannedMin = slot && slot.start <= startedAt.current ? Math.round((slot.end.getTime() - startedAt.current.getTime()) / 60000) : 60
  const elapsed = Math.floor((now.getTime() - startedAt.current.getTime()) / 1000)
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0')
  const ss = String(elapsed % 60).padStart(2, '0')

  const finish = async () => {
    closeSession()
    const s = await db.sessions.get(sessionId)
    if (s) await saveOne('sessions', { ...s, endedAt: iso() })
    setEnded(true)
  }

  /** Copies a number. The automatic copy after a call stays quiet if the browser refuses it. */
  const copy = async (phone: string, id: string, quiet = false) => {
    try {
      await navigator.clipboard.writeText(phone)
      setCopied(id)
    } catch {
      if (!quiet) toast('This browser did not allow copying.')
    }
  }

  const save = async (outcome: Outcome, d: CallDetails) => {
    if (!contact || !order) return
    const undo: Undo = await logCall(contact, outcome, { ...d, sessionId })
    const id = contact.id
    const typed = note
    setDrafts(({ [id]: _, ...rest }) => rest)
    const at = idx
    patchSession({ dialed: undefined })
    const after = await db.contacts.get(id)
    const ahead = await refreshAhead(order, idx, savedSession()?.skipped)
    const nextItem = ahead[idx + 1]
    const nextContact = nextItem ? await db.contacts.get(nextItem.id) : undefined
    if (outcome === 'demo') setMeeting(after ?? null)
    const run = async () => {
      lastUndo.current = null
      setMeeting((m) => (m?.id === id ? null : m))
      await undoCall(undo, sessionId)
      setDrafts((x) => ({ ...x, [id]: typed }))
      openSession()
      setEnded(false)
      setIdx(at)
    }
    lastUndo.current = run
    const when = after?.followUpAt ?? after?.retryAt
    toast(`${contact.company} → ${after ? landsIn(after) : OUTCOME_LABEL[outcome]}${when ? ` · ${fmtWhen(when)}` : ''}`, { label: 'Undo', run })
    if (nextContact && fine && settings.autoCopy) copy(nextContact.phone, nextContact.id, true)
    setOrder(ahead)
    next(ahead)
  }

  /** Undo of a meeting or proposal step: puts the clinic back as it was and returns to it. */
  const restore = async (before: Contact, at: number) => {
    lastUndo.current = null
    await saveOne('contacts', before)
    openSession()
    setEnded(false)
    setIdx(at)
  }
  /** After a meeting or proposal step (no call is logged), on to the next clinic. */
  const moved = (before: Contact) => {
    const at = idx
    patchSession({ dialed: undefined })
    lastUndo.current = () => restore(before, at)
    next()
  }

  const next = (list = order) => {
    if (list && idx + 1 >= list.length) finish()
    else setIdx(idx + 1)
  }

  const skip = () => {
    if (!order || !current) return
    if (idx + 1 >= order.length) return toast('That was the last one')
    patchSession({ dialed: undefined, skipped: [...(savedSession()?.skipped ?? []).filter((x) => x !== current.id), current.id] })
    setOrder([...order.slice(0, idx), ...order.slice(idx + 1), current])
  }

  // Keyboard on a computer: Alt+C copies the number, Alt+S skips, Alt+0 undoes. Alt+1–7 live in the result panel.
  const keys = useRef({ copy: () => {}, skip, undo: () => {} })
  keys.current = {
    copy: () => contact && copy(contact.phone, contact.id),
    skip,
    undo: () => lastUndo.current?.(),
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey) return
      const act = { KeyC: keys.current.copy, KeyS: keys.current.skip, Digit0: keys.current.undo }[e.code]
      if (!act) return
      e.preventDefault()
      act()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (ended || (order && order.length === 0)) {
    const calls = sessionCalls ?? []
    const connected = calls.filter((c) => CONNECTED.includes(c.outcome)).length
    const meetings = calls.filter((c) => c.outcome === 'demo').length
    return (
      <div className="pt-safe mx-auto max-w-lg px-4 py-8">
        <h1 className="text-2xl font-semibold">{calls.length ? 'Session done' : 'Nothing left to call'}</h1>
        <p className="mt-1 text-slate-500">
          {mm}:{ss} on the phone
        </p>
        {meeting && (
          <div className="mt-4">
            <MeetingSaved c={meeting} now={now} onClose={() => setMeeting(null)} />
          </div>
        )}
        <div className="mt-6 grid grid-cols-3 gap-3">
          {[
            ['Calls', calls.length],
            ['Answered', connected],
            ['Meetings', meetings],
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
              openSession()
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

  if (!order || !contact || !current) return <div className="pt-safe p-8 text-center text-slate-500">Loading…</div>

  const listNames = (lists ?? []).filter((l) => contact.listIds.includes(l.id))
  const listScript = listNames.find((l) => l.script)
  const hoursToday = todayHours(contact.hours, now)
  const past = (history ?? []).filter((h) => !h.deleted)
  // The last thing written about this clinic, on top: the follow-up's note, or the latest call note.
  const noted = past.find((h) => h.note)
  const lastNote =
    current.kind === 'followup' && contact.followUpNote
      ? { at: contact.lastCallAt, text: contact.followUpNote }
      : noted && { at: noted.at, text: noted.note! }
  const opener = openerFor(contact, current.kind === 'followup')
  const fill = (k: Parameters<typeof scriptText>[0]) => fillScript(scriptText(k, settings, contact.kind), contact, settings, now)
  const max = settings.maxAttempts
  const done = inRound(contact) && contact.stage !== 'paused' ? Math.min(contact.step ?? contact.attempts, max) : 0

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

      <div className="pb-safe flex-1 space-y-3 px-4">
        {meeting && <MeetingSaved c={meeting} now={now} onClose={() => setMeeting(null)} />}
        <Card className="p-4">
          <div className="flex items-start justify-between gap-2">
            <Badge tone={current.kind === 'followup' ? 'amber' : contact.stage === 'new' || contact.stage === 'paused' ? 'blue' : 'slate'}>
              {kindLabel(contact, current.kind, max, now)}
            </Badge>
            <span className="truncate text-xs text-slate-500">{listNames.map((l) => l.name).join(', ')}</span>
          </div>
          <h1 className="mt-2 flex flex-wrap items-center gap-x-2 text-xl font-semibold leading-tight">
            {contact.company}
            {!inRound(contact) && current.kind !== 'loom' && <Badge tone={STAGE_TONE[contact.stage]}>{STAGE_LABEL[contact.stage]}</Badge>}
          </h1>
          {contact.person && <div className="mt-0.5 text-slate-600 dark:text-slate-300">{contact.person}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-500">
            {contact.area && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={14} aria-hidden /> {contact.area}
              </span>
            )}
            {hoursToday && <span>Today {hoursToday}</span>}
            {contact.website && (
              <a href={contact.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400">
                <ExternalLink size={14} aria-hidden /> {new URL(contact.website).hostname.replace(/^www\./, '')}
              </a>
            )}
          </div>
          {inRound(contact) && (
            <div className="mt-3 flex items-center gap-1" role="img" aria-label={`${done} of ${max} calls made in this round`}>
              {Array.from({ length: max }, (_, i) => (
                <span key={i} className={cx('h-1.5 w-6 rounded-full', i < done ? 'bg-slate-500' : 'bg-slate-200 dark:bg-slate-700')} />
              ))}
            </div>
          )}
          <div className="mt-3">
            <ContactFacts c={contact} now={now} />
          </div>
          {contact.loomAt && contact.stage === 'loom' && (
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
              Loom sent {fmtWhen(contact.loomAt, now)}
              {contact.loomUrl && loomLink(contact.loomUrl) && (
                <>
                  {' · '}
                  <a href={loomLink(contact.loomUrl)!} target="_blank" rel="noopener noreferrer" className="font-medium text-sky-700 underline underline-offset-2 dark:text-sky-400">
                    Open the Loom
                  </a>
                </>
              )}
              {contact.testReply && <span className="block">Their reply to the test: {contact.testReply}</span>}
            </p>
          )}
          {lastNote && (
            <p className="mt-3 border-l-4 border-amber-400 bg-amber-50 py-2 pl-3 pr-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
              {lastNote.at && <span className="font-semibold">{fmtWhen(lastNote.at, now)}: </span>}
              {lastNote.text}
            </p>
          )}
          {past.length > 0 && (
            <ul className="mt-3 space-y-0.5 text-sm text-slate-600 dark:text-slate-400">
              {past.slice(0, 3).map((h) => (
                <li key={h.id}>
                  <span className="font-medium">{fmtWhen(h.at, now)}</span> · {OUTCOME_LABEL[h.outcome]}
                  {h.reason && ` · ${h.reason}`}
                  {h.note && h.note !== lastNote?.text && ` · ${h.note}`}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="flex gap-2">
          <a
            href={`tel:${contact.phone}`}
            onClick={() => markDialed(contact.id)}
            className="flex h-16 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-semibold text-white hover:bg-emerald-700 active:bg-emerald-800"
          >
            <Phone size={22} aria-hidden /> {formatPhone(contact.phone)}
          </a>
          {fine && (
            <button
              onClick={() => copy(contact.phone, contact.id)}
              aria-label="Copy the number"
              aria-keyshortcuts="Alt+C"
              title={`Copy the number (${MOD}C)`}
              className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-2xl bg-white text-xs ring-1 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-700"
            >
              {copied === contact.id ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />}
              <span className="text-slate-500">{copied === contact.id ? 'Copied' : `${MOD}C`}</span>
            </button>
          )}
          <button
            onClick={skip}
            aria-label="Skip for now"
            aria-keyshortcuts="Alt+S"
            title={fine ? `Skip for now (${MOD}S)` : 'Skip for now'}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white ring-1 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-700"
          >
            <SkipForward size={22} />
          </button>
        </div>

        {!!contact.phones?.length && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-500">Other numbers</span>
            {contact.phones.map((p) => (
              <a
                key={p}
                href={`tel:${p}`}
                onClick={() => markDialed(contact.id)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 font-medium ring-1 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-700"
              >
                <Phone size={14} aria-hidden /> {formatPhone(p)}
              </a>
            ))}
          </div>
        )}

        <Card className="space-y-3 p-4">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{SCRIPT_NAME[opener]}</h2>
            <p lang="es" className="mt-1 text-[15px] leading-relaxed">
              {fill(opener)}
            </p>
          </div>
          {/* The pitch to the decision maker is for cold calls, not after the Loom, a meeting or a proposal. */}
          {opener !== 'afterLoom' && contact.stage !== 'demo' && contact.stage !== 'proposal' && (
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{SCRIPT_NAME.boss}</h2>
              <p lang="es" className="mt-1 text-[15px] leading-relaxed">
                {contact.hook && <strong className="font-semibold">{contact.hook.trim()} </strong>}
                {fill('boss')}
              </p>
              {!contact.hook && (
                <button onClick={() => go(`contact/${contact.id}`)} className="mt-1 text-xs font-medium text-slate-500 underline underline-offset-2">
                  Add an opening detail from their website
                </button>
              )}
            </div>
          )}
          <details>
            <summary className="cursor-pointer text-sm font-medium text-slate-600 dark:text-slate-300">{SCRIPT_NAME.email}</summary>
            <p lang="es" className="mt-1 text-[15px] leading-relaxed">
              {fill('email')}
            </p>
          </details>
          {listScript?.script && (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-slate-600 dark:text-slate-300">Script for {listScript.name}</summary>
              <p className="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed">{listScript.script}</p>
            </details>
          )}
          {settings.opener?.trim() && (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-slate-600 dark:text-slate-300">Your extra script</summary>
              <p className="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed">{settings.opener}</p>
            </details>
          )}
          <FileInfo c={contact} className="text-slate-600 dark:text-slate-300" />
          {(!settings.me?.trim() || !settings.company?.trim()) && (
            <a href="#/settings" className="block text-sm font-medium text-sky-700 underline underline-offset-2 dark:text-sky-400">
              Add your name and company in Settings
            </a>
          )}
        </Card>

        {(contact.stage === 'demo' || contact.stage === 'proposal') && (
          <Card className="p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{contact.stage === 'demo' ? 'After the meeting' : 'The proposal'}</h2>
            <StageSteps c={contact} settings={settings} onMoved={moved} undoTo={(b) => restore(b, idx)} />
          </Card>
        )}

        <div ref={outcomesRef} className="pt-1">
          <OutcomePanel
            contact={contact}
            settings={settings}
            note={note}
            setNote={setNote}
            onSave={save}
            hotkeys
            noteRef={noteRef}
            highlight={back}
            heading={back ? `How did the call with ${contact.company} go?` : 'How did it go?'}
          />
        </div>

        {fine && (
          <p className="pt-2 text-center text-xs text-slate-500">
            {MOD}1–7 result · {MOD}C copy number · {MOD}S skip · {MOD}0 undo · {MOD === '⌥' ? '⌘↵' : 'Ctrl+↵'} save
          </p>
        )}
      </div>
    </div>
  )
}
