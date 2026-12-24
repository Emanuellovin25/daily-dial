import { useEffect, useRef, useState, type Ref } from 'react'
import { Check, ChevronRight, Copy, ExternalLink, Phone, Star } from 'lucide-react'
import { LOOM_CALLS, OUTCOMES, OUTCOME_LABEL, REASONS, STAGE_LABEL, type Contact, type Outcome, type Settings, type Stage } from '../types'
import { addDays, atTime, dayKey, fmtDate, fmtWhen, fromLocalInput } from '../lib/dates'
import { addCallDays, calOf, callDayLabel, nextCallDay, quickTimes, type Cal } from '../lib/calendar'
import type { CallDetails } from '../lib/actions'
import { markDialed } from '../lib/session'
import { personName, scriptText, toggleChip } from '../lib/scripts'
import { updateContact } from '../db'
import { loomDue, loomDueAt, loomLink, markLoomSent } from '../lib/pipeline'
import { openStatus } from '../lib/hours'
import { formatPhone } from '../lib/phone'
import { Badge, Button, Field, cx, go, inputCls, useToast, type Tone } from './ui'
import { inRound, isOpen, nextCallNo, type QueueKind } from '../lib/queue'

export const STAGE_TONE: Record<Stage, Tone> = {
  new: 'blue',
  attempted: 'slate',
  talked: 'amber',
  interested: 'violet',
  test: 'violet',
  loom: 'violet',
  demo: 'green',
  proposal: 'green',
  paused: 'slate',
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

/** Opens the call screen on this contact while the phone dials, so the result can be picked right after. */
export function startCall(id: string) {
  markDialed(id)
  go(`session/${id}`)
}

/** What the file said about the business that has no field of its own. */
export function FileInfo({ c, className }: { c: Contact; className?: string }) {
  const extras = Object.entries(c.extras ?? {}).filter(([, v]) => v)
  if (!extras.length) return null
  return (
    <details className={className}>
      <summary className="cursor-pointer text-sm font-medium">More info from the file ({extras.length})</summary>
      <dl className="mt-2 divide-y divide-slate-100 text-sm dark:divide-slate-800">
        {extras.map(([k, v]) => (
          <div key={k} className="py-2">
            <dt className="text-xs text-slate-500">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

export function ContactRow({ c, kind, now, rounds }: { c: Contact; kind?: QueueKind; now: Date; rounds?: number }) {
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
          {kind === 'loom' && c.followUpAt && (
            <Badge tone={overdue ? 'red' : 'violet'}>
              After the Loom · call {loomCallNo(c)} of {LOOM_CALLS} · {fmtWhen(c.followUpAt, now)}
            </Badge>
          )}
          {kind === 'retry' && (
            <Badge>
              Call {nextCallNo(c)}
              {rounds ? ` of ${rounds}` : ''}
            </Badge>
          )}
          {kind === 'new' && c.stage === 'paused' && <Badge tone="blue">Back after a pause</Badge>}
          {kind !== 'new' && kind !== 'loom' && c.stage !== 'new' && c.stage !== 'attempted' && <Badge tone={STAGE_TONE[c.stage]}>{STAGE_LABEL[c.stage]}</Badge>}
          {c.tier && <Badge tone="violet">{c.tier}</Badge>}
          <OpenBadge hours={c.hours} now={now} />
        </div>
      </button>
      {isOpen(c) && (
        <a
          href={`tel:${c.phone}`}
          onClick={() => startCall(c.id)}
          aria-label={`Call ${c.company}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300"
        >
          <Phone size={18} />
        </a>
      )}
      <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden />
    </div>
  )
}

/** Which of the calls after the Loom comes next (1 to LOOM_CALLS). */
export const loomCallNo = (c: Contact) => Math.min((c.loomCalls ?? 0) + 1, LOOM_CALLS)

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

/** Quick dates for a follow-up, all on calling days, in Spain's time. */
export function presetDates(now: Date, defaultTime: string, cal: Cal) {
  const later = new Date(Math.ceil((now.getTime() + 2 * 3600_000) / 900_000) * 900_000)
  const next = nextCallDay(now, cal, true)
  const on = (d: Date) => atTime(nextCallDay(d, cal), defaultTime)
  return [
    { label: 'In 2 hours', at: later },
    { label: callDayLabel(next, now), at: atTime(next, defaultTime) },
    { label: 'In 3 days', at: atTime(addCallDays(now, 3, cal), defaultTime) },
    { label: 'Next week', at: on(addDays(now, 7)) },
    { label: 'In 2 weeks', at: on(addDays(now, 14)) },
    { label: 'In a month', at: on(addDays(now, 30)) },
  ]
}

/** Alt on Windows and Linux, ⌥ on a Mac. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt+'
/** True on a computer with a mouse or trackpad, where shortcuts and the note cursor make sense. */
export const finePointer = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches

const OUTCOME_STYLE: Partial<Record<Outcome, string>> = {
  test: 'ring-violet-300 dark:ring-violet-800',
  demo: 'ring-emerald-400 dark:ring-emerald-700',
  dnc: 'text-red-700 dark:text-red-400',
  wrong_number: 'text-red-700 dark:text-red-400',
}
/** Columns each button takes in a 6-column grid: 2 on the first row, 3 on the second, 2 on the last. */
const SPAN: Record<string, string> = { no_answer: 'col-span-3', gatekeeper: 'col-span-3', dnc: 'col-span-3', wrong_number: 'col-span-3' }

/** Where each result sends the contact, said on its button. */
export function goesTo(o: Outcome, c: Contact, rounds: number): string {
  switch (o) {
    case 'no_answer':
    case 'busy':
    case 'gatekeeper':
      if (c.stage === 'loom') return loomCallNo(c) >= LOOM_CALLS ? 'Paused' : `Call ${loomCallNo(c) + 1} of ${LOOM_CALLS}`
      if (!inRound(c)) return 'Stays, call again'
      return nextCallNo(c) >= rounds ? 'Paused' : `Call ${nextCallNo(c) + 1} of ${rounds}`
    case 'callback':
      return ['test', 'loom', 'demo', 'proposal'].includes(c.stage) ? `Stays in ${STAGE_LABEL[c.stage]}` : 'Interested'
    case 'test':
      return 'Test'
    case 'demo':
      return 'Meeting'
    case 'dnc':
      return 'Do not call'
    default:
      return 'Out of the list'
  }
}

/** A second tap this soon after a save is the same tap: it must not land on the next contact. */
const TAP_MS = 700

/** Results that open a short form before saving. */
const WITH_FORM: Outcome[] = ['callback', 'test', 'demo', 'dnc']

interface Form {
  date: string
  time: string
  dm: boolean
  reason: string
  who: string
  channel: 'WhatsApp' | 'Email'
  to: string
  err: string
}
/** Who the test message pretends to be. */
export const asWho = (c: Contact) => ((c.kind ?? 'clinic') === 'clinic' ? 'patient' : 'customer')

const blank = (c: Contact): Form => ({ date: '', time: '', dm: false, reason: '', who: personName(c), channel: 'WhatsApp', to: '', err: '' })

/**
 * Note, quick notes and the seven results. Most results save in one tap; call back, meeting,
 * test and refusal open a short form, where the quick times also save in one tap.
 * With `hotkeys`: Alt+1–7 picks a result, Esc closes the form, Ctrl/⌘+Enter saves it.
 */
export function OutcomePanel({
  contact,
  settings,
  note,
  setNote,
  onSave,
  hotkeys,
  noteRef,
  heading = 'How did it go?',
  highlight,
  request,
}: {
  contact: Contact
  settings: Settings
  note: string
  setNote: (s: string) => void
  onSave: (o: Outcome, d: CallDetails) => void | Promise<void>
  hotkeys?: boolean
  noteRef?: Ref<HTMLTextAreaElement>
  heading?: string
  highlight?: boolean
  /** Opens a result's form from outside, e.g. from the stage path. Change `n` to open it again. */
  request?: { outcome: Outcome; n: number }
}) {
  const [open, setOpen] = useState<Outcome | null>(null)
  const [f, setF] = useState<Form>(() => blank(contact))
  const cal: Cal = calOf(settings)
  const now = new Date()
  const fine = finePointer()

  useEffect(() => {
    setOpen(null)
    setF(blank(contact))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact.id])

  useEffect(() => {
    if (!request) return
    setOpen(request.outcome)
    setF((x) => ({ ...x, err: '', date: x.date || dayKey(nextCallDay(new Date(), cal, true)) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.n])

  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p, err: '' }))
  const base = (): CallDetails => ({ note: note.trim() || undefined })
  // The form closes once the result is saved.
  const saving = useRef(false)
  const savedAt = useRef(0)
  const tooSoon = () => saving.current || Date.now() - savedAt.current < TAP_MS
  const done = async (o: Outcome, d: CallDetails) => {
    if (tooSoon()) return
    saving.current = true
    setOpen(null)
    try {
      await onSave(o, d)
    } finally {
      saving.current = false
      savedAt.current = Date.now()
    }
  }

  const pick = (o: Outcome) => {
    if (tooSoon()) return
    if (WITH_FORM.includes(o)) {
      setOpen((cur) => (cur === o ? null : o))
      setF((x) => ({ ...x, err: '', date: x.date || dayKey(nextCallDay(now, cal, true)) }))
    } else done(o, base())
  }

  const saveAt = (o: Outcome, at: Date) => done(o, { ...base(), followUpAt: at.toISOString(), dm: o === 'callback' ? f.dm : true })

  const submit = () => {
    if (!open) return
    if (open === 'callback' || open === 'demo') {
      const at = fromLocalInput(`${f.date}T${f.time || '10:00'}`)
      if (!f.date || Number.isNaN(at.getTime())) return setF((x) => ({ ...x, err: 'Pick a day.' }))
      return saveAt(open, at)
    }
    if (open === 'test') {
      if (!f.who.trim() || !f.to.trim()) return setF((x) => ({ ...x, err: 'Fill in who agreed and where the video goes.' }))
      return done('test', { ...base(), dm: true, consent: { who: f.who.trim(), channel: f.channel, to: f.to.trim() } })
    }
    if (open === 'dnc') done('dnc', { ...base(), dm: f.dm, reason: f.reason || undefined })
  }

  // The latest pick and submit, for the keyboard handler.
  const keys = useRef({ pick, submit, open })
  keys.current = { pick, submit, open }
  useEffect(() => {
    if (!hotkeys) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-7]$/.test(e.code)) {
        e.preventDefault()
        keys.current.pick(OUTCOMES[Number(e.code.slice(5)) - 1])
      } else if (e.key === 'Escape' && keys.current.open) {
        setOpen(null)
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && keys.current.open) {
        e.preventDefault()
        keys.current.submit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hotkeys])

  // The dental note reads right for contractors and partners too.
  const chips = settings.chips.map((c) => (c === 'Doctor decides' && (contact.kind ?? 'clinic') !== 'clinic' ? 'Owner decides' : c))
  const chipOn = (c: string) => note.split(/;\s*/).map((x) => x.trim()).includes(c)
  const quick = (o: 'callback' | 'demo') => (
    <div>
      <div className="mb-1.5 text-xs font-medium text-slate-500">One tap saves</div>
      <div className="flex flex-wrap gap-1.5">
        {quickTimes(o === 'demo' ? 'meeting' : 'callback', now, cal).map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => saveAt(o, q.at)}
            className="rounded-lg bg-white px-3 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-700 dark:hover:bg-slate-800"
          >
            {q.label}
          </button>
        ))}
      </div>
    </div>
  )
  const when = (
    <div className="grid grid-cols-2 gap-2">
      <Field label={open === 'demo' ? 'Meeting day' : 'Day'}>
        <input type="date" value={f.date} min={dayKey(now)} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
      </Field>
      <Field label="Spain's time">
        <input type="time" value={f.time} onChange={(e) => set({ time: e.target.value })} className={inputCls} />
      </Field>
    </div>
  )
  const dm = (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={f.dm} onChange={(e) => set({ dm: e.target.checked })} className="h-4 w-4" /> I spoke to the person who decides
    </label>
  )

  return (
    <div className={cx('rounded-2xl', highlight && 'bg-amber-50 p-3 ring-2 ring-amber-400 dark:bg-amber-950/40')}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={`note-${contact.id}`} className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {heading}
        </label>
        {hotkeys && fine && <span className="text-xs text-slate-500">{MOD}1–7 result</span>}
      </div>
      <textarea
        id={`note-${contact.id}`}
        ref={noteRef}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="Note: who decides, when to find them, what they said"
        className={cx(inputCls, 'resize-none')}
      />
      {settings.chips.length > 0 && (
        <div className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]" role="group" aria-label="Quick notes">
          {chips.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={chipOn(c)}
              onClick={() => setNote(toggleChip(note, c))}
              className={cx(
                'shrink-0 rounded-full px-3 py-1.5 text-sm ring-1',
                chipOn(c)
                  ? 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900 dark:ring-white'
                  : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700',
              )}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 grid grid-cols-6 gap-2" role="group" aria-label="Result of the call">
        {OUTCOMES.map((o, i) => (
          <button
            key={o}
            type="button"
            onClick={() => pick(o)}
            aria-pressed={WITH_FORM.includes(o) ? open === o : undefined}
            aria-keyshortcuts={hotkeys ? `Alt+${i + 1}` : undefined}
            className={cx(
              'relative min-h-12 rounded-xl bg-white px-2 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50 active:scale-[.98] dark:bg-slate-900 dark:ring-slate-700 dark:hover:bg-slate-800',
              SPAN[o] ?? 'col-span-2',
              OUTCOME_STYLE[o],
              open === o && 'ring-2 ring-slate-900 dark:ring-white',
            )}
          >
            {hotkeys && fine && <kbd className="absolute left-1.5 top-1 font-sans text-[10px] text-slate-400">{i + 1}</kbd>}
            {OUTCOME_LABEL[o]}
            <span className="mt-0.5 block text-xs font-normal text-slate-500 dark:text-slate-400">{goesTo(o, contact, settings.maxAttempts)}</span>
          </button>
        ))}
      </div>
      {open && (
        <form
          className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200 dark:bg-slate-800/50 dark:ring-slate-700"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          {open === 'callback' && (
            <>
              {dm}
              {quick('callback')}
              {when}
            </>
          )}
          {open === 'demo' && (
            <>
              {quick('demo')}
              {when}
            </>
          )}
          {open === 'test' && (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300">Ask them to agree to all three: the test as a {asWho(contact)}, the video, and a call after. It is saved with the date and time.</p>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Who agreed">
                  <input value={f.who} onChange={(e) => set({ who: e.target.value })} className={inputCls} />
                </Field>
                <Field label="Video by">
                  <select value={f.channel} onChange={(e) => set({ channel: e.target.value as Form['channel'] })} className={inputCls}>
                    <option>WhatsApp</option>
                    <option>Email</option>
                  </select>
                </Field>
              </div>
              <Field label={f.channel === 'Email' ? 'Email for the video' : 'WhatsApp number for the video'}>
                <input
                  value={f.to}
                  onChange={(e) => set({ to: e.target.value })}
                  inputMode={f.channel === 'Email' ? 'email' : 'tel'}
                  className={inputCls}
                />
              </Field>
            </>
          )}
          {open === 'dnc' && (
            <>
              <Field label="Reason">
                <select value={f.reason} onChange={(e) => set({ reason: e.target.value })} className={inputCls}>
                  <option value="">They didn't say</option>
                  {REASONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              {dm}
              <p className="text-sm text-slate-600 dark:text-slate-300">The number is blocked: it won't be called again, even if it comes back in an imported list.</p>
            </>
          )}
          {f.err && (
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">
              {f.err}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" variant={open === 'dnc' ? 'danger' : 'call'} className="flex-1">
              Save{hotkeys && fine ? <kbd className="font-sans text-xs opacity-80">{MOD === '⌥' ? '⌘↵' : 'Ctrl+↵'}</kbd> : null}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}

/**
 * The test as a patient, after they agreed on the phone: what they agreed to, the message to send
 * in the evening from your own phone, then the Loom with what happened: their reply, the link,
 * and a button to mark it sent. After the Loom the clinic gets LOOM_CALLS calls.
 */
export function PatientTest({ c, settings, now, compact }: { c: Contact; settings: Settings; now: Date; compact?: boolean }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const [reply, setReply] = useState(c.testReply ?? '')
  const [url, setUrl] = useState(c.loomUrl ?? '')
  const [err, setErr] = useState('')
  useEffect(() => setReply(c.testReply ?? ''), [c.id, c.testReply])
  useEffect(() => setUrl(c.loomUrl ?? ''), [c.id, c.loomUrl])
  const msg = scriptText('test', settings, c.kind)
  const patch = (p: Partial<Contact>) => updateContact(c.id, (cur) => ({ ...cur, ...p }))
  const ids = `pt-${compact ? 'c' : 'f'}-${c.id}`

  /** Saves the link when it is one; says so when it is not. */
  const saveUrl = () => {
    const link = loomLink(url)
    if (link === null) return setErr('Paste a link that starts with http:// or https://.')
    setErr('')
    if (link !== c.loomUrl) patch({ loomUrl: link })
  }

  const sendLoom = async () => {
    const link = loomLink(url)
    if (link === null) return setErr('Paste a link that starts with http:// or https://.')
    let before: Contact | undefined
    const saved = await updateContact(c.id, (cur) => {
      before = cur
      return markLoomSent(cur, settings, new Date(), { url: link, reply: reply.trim() || undefined })
    })
    if (saved?.followUpAt)
      toast(`Loom sent. Call 1 of ${LOOM_CALLS}: ${fmtWhen(saved.followUpAt)}`, before && { label: 'Undo', run: () => updateContact(c.id, () => before!) })
  }

  const due = loomDue(c, now)
  const href = c.loomUrl ? loomLink(c.loomUrl) : undefined

  return (
    <div className="space-y-2 text-sm">
      {compact ? (
        <button onClick={() => go(`contact/${c.id}`)} className="text-left font-semibold hover:underline">
          {c.company}
        </button>
      ) : (
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Test as a {asWho(c)}</h2>
      )}
      {c.consent ? (
        <p className="text-slate-600 dark:text-slate-300">
          {c.consent.who || 'They'} agreed to the test, the video by {c.consent.channel}
          {c.consent.to && ` to ${c.consent.to}`} and a call after.{' '}
          <span className="whitespace-nowrap text-slate-500">Saved {fmtWhen(c.consent.at, now)}.</span>
        </p>
      ) : (
        <p className="text-amber-800 dark:text-amber-300">No agreement saved for this clinic.</p>
      )}
      {!c.testSentAt && !c.loomAt ? (
        <>
          {!compact && <p className="text-slate-600 dark:text-slate-300">Send it in the evening, as a {asWho(c)}, to their own WhatsApp. {asWho(c) === 'patient' ? "Don't invent symptoms and don't book a real appointment." : "Don't book a real visit."}</p>}
          <blockquote lang="es" className="border-l-4 border-slate-300 pl-3 text-[15px] italic dark:border-slate-600">
            {msg}
          </blockquote>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(msg)
                  setCopied(true)
                } catch {
                  /* the text stays on screen to select */
                }
              }}
            >
              {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? 'Copied' : 'Copy the message'}
            </Button>
            <Button size="sm" onClick={() => patch({ testSentAt: new Date().toISOString() })}>
              I sent the test message
            </Button>
          </div>
        </>
      ) : !c.loomAt ? (
        <>
          <p>
            <Check size={14} className="mr-1 inline" aria-hidden />
            Test sent {fmtWhen(c.testSentAt!, now)}.{' '}
            {due ? (
              <span className="font-medium">Time for the Loom: show them what happened.</span>
            ) : (
              <span className="text-slate-600 dark:text-slate-300">
                Loom from {fmtDate(loomDueAt(c)!, { weekday: 'long', day: 'numeric', month: 'short' })}, once you see whether and when they reply.
              </span>
            )}
          </p>
          <Field label="Their reply, and when">
            <textarea
              id={`${ids}-reply`}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              onBlur={() => reply.trim() !== (c.testReply ?? '') && patch({ testReply: reply.trim() || undefined })}
              rows={2}
              placeholder="Replied Wednesday 9:40 with the price; no call-back offered"
              className={cx(inputCls, 'resize-y')}
            />
          </Field>
          <Field label="Loom link">
            <input
              id={`${ids}-url`}
              type="url"
              inputMode="url"
              autoComplete="off"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value)
                setErr('')
              }}
              onBlur={saveUrl}
              placeholder="https://www.loom.com/share/…"
              aria-invalid={!!err || undefined}
              aria-describedby={err ? `${ids}-err` : undefined}
              className={inputCls}
            />
          </Field>
          {err && (
            <p id={`${ids}-err`} role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">
              {err}
            </p>
          )}
          <Button size="sm" variant={due ? 'primary' : 'secondary'} onClick={sendLoom}>
            I sent the Loom
          </Button>
        </>
      ) : (
        <>
          <p>
            <Check size={14} className="mr-1 inline" aria-hidden />
            Loom sent {fmtWhen(c.loomAt, now)}.{' '}
            {href && (
              <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-sky-700 underline underline-offset-2 dark:text-sky-400">
                Open the Loom <ExternalLink size={13} aria-hidden />
              </a>
            )}
          </p>
          {c.testReply && <p className="text-slate-600 dark:text-slate-300">Their reply to the test: {c.testReply}</p>}
          {c.stage === 'loom' && (
            <p className="text-slate-600 dark:text-slate-300">
              {c.loomCalls ? `${c.loomCalls} of ${LOOM_CALLS} calls after the Loom unanswered. ` : ''}
              {c.followUpAt ? `Call ${loomCallNo(c)} of ${LOOM_CALLS}: ${fmtWhen(c.followUpAt, now)}.` : ''} After {LOOM_CALLS} unanswered calls it rests {settings.pauseDays} days, then starts again as new.
            </p>
          )}
        </>
      )}
      {c.testSentAt && !c.loomAt && !compact && (
        <button onClick={() => patch({ testSentAt: undefined })} className="text-xs text-slate-500 underline underline-offset-2">
          Test not sent after all
        </button>
      )}
      {c.stage === 'loom' && !c.loomCalls && !compact && (
        <button
          onClick={() => patch({ stage: 'test', loomAt: undefined, loomCalls: undefined, followUpAt: undefined })}
          className="text-xs text-slate-500 underline underline-offset-2"
        >
          Loom not sent after all
        </button>
      )}
    </div>
  )
}
