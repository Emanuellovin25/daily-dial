import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ExternalLink, MapPin, Phone, Trash2 } from 'lucide-react'
import { db, updateContact } from '../db'
import { eraseContact, logCall, undoCall, type CallDetails } from '../lib/actions'
import { fmtWhen, fromLocalInput, toLocalInput } from '../lib/dates'
import { calOf, halfStart } from '../lib/calendar'
import { todayHours } from '../lib/hours'
import { formatPhone } from '../lib/phone'
import { MOVE_LABEL, landsIn, moveStage, type Move } from '../lib/pipeline'
import { OUTCOME_LABEL, STAGE_LABEL, type Contact, type Outcome, type Stage } from '../types'
import { Badge, Button, Card, Field, PageHeader, Sheet, cx, inputCls, useNow, useSettings, useToast } from '../components/ui'
import { ContactFacts, FileInfo, OutcomePanel, PatientTest, presetDates, startCall } from '../components/contact'
import { MeetingSaved, PipelineCard } from '../components/pipeline'
import { isOpen, nextCallNo } from '../lib/queue'

const STAGES: Stage[] = ['new', 'attempted', 'paused', 'talked', 'interested', 'test', 'loom', 'demo', 'proposal', 'won', 'lost', 'dnc', 'invalid']

export default function ContactDetail({ id }: { id: string }) {
  const now = useNow()
  const toast = useToast()
  const settings = useSettings()
  const c = useLiveQuery(() => db.contacts.get(id), [id])
  const calls = useLiveQuery(() => db.calls.where('contactId').equals(id).reverse().sortBy('at'), [id])
  const lists = useLiveQuery(() => db.lists.toArray(), [])
  const [note, setNote] = useState('')
  const [notes, setNotes] = useState('')
  const [hook, setHook] = useState('')
  const [email, setEmail] = useState('')
  const [editFollow, setEditFollow] = useState(false)
  const [when, setWhen] = useState('')
  const [followNote, setFollowNote] = useState('')
  const [confirmErase, setConfirmErase] = useState(false)
  // A result form opened from the stage path (Test, Meeting), and the meeting just saved.
  const [request, setRequest] = useState<{ outcome: Outcome; n: number }>()
  const [meetingSaved, setMeetingSaved] = useState(false)
  const logRef = useRef<HTMLElement>(null)

  useEffect(() => setMeetingSaved(false), [id])
  useEffect(() => setNotes(c?.notes ?? ''), [c?.id, c?.notes])
  useEffect(() => setHook(c?.hook ?? ''), [c?.id, c?.hook])
  useEffect(() => setEmail(c?.email ?? ''), [c?.id, c?.email])

  if (c === undefined) return <PageHeader title="" back />
  if (!c || c.deleted)
    return (
      <>
        <PageHeader title="Contact not found" back />
        <p className="px-4 text-slate-500">It may have been erased.</p>
      </>
    )

  const update = (patch: Partial<Contact>) => updateContact(c.id, (cur) => ({ ...cur, ...patch }))
  const setStage = (stage: Stage) => {
    if (stage in MOVE_LABEL) updateContact(c.id, (cur) => moveStage(cur, stage as Move, settings))
    else update({ stage })
  }
  const defaultTime = halfStart(settings, 'am')
  const cal = calOf(settings)

  const save = async (o: Outcome, opts: CallDetails) => {
    const undo = await logCall(c, o, opts)
    setNote('')
    setMeetingSaved(o === 'demo')
    const after = await db.contacts.get(c.id)
    toast(`${OUTCOME_LABEL[o]} → ${landsIn(after ?? c)}`, {
      label: 'Undo',
      run: () => {
        setMeetingSaved(false)
        undoCall(undo)
      },
    })
  }

  const hoursToday = todayHours(c.hours, now)
  const memberOf = (lists ?? []).filter((l) => c.listIds.includes(l.id) && !l.deleted)

  return (
    <>
      <PageHeader title={c.company} subtitle={c.person} back />
      <div className="space-y-4 px-4 pb-8">
        <Card className="space-y-3 p-4">
          <ContactFacts c={c} now={now} />
          <div className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
            {(c.address || c.area) && (
              <div className="flex gap-1.5">
                <MapPin size={16} className="mt-0.5 shrink-0" aria-hidden /> {c.address || c.area}
              </div>
            )}
            {hoursToday && <div>Today: {hoursToday}</div>}
            {c.website && (
              <a href={c.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400">
                <ExternalLink size={14} aria-hidden /> {new URL(c.website).hostname.replace(/^www\./, '')}
              </a>
            )}
          </div>
          {isOpen(c) || c.stage === 'won' ? (
            [c.phone, ...(c.phones ?? [])].map((p, i) => (
              <a
                key={p}
                href={`tel:${p}`}
                onClick={() => isOpen(c) && startCall(c.id)}
                className={cx(
                  'flex items-center justify-center gap-2 rounded-2xl font-semibold',
                  i ? 'h-11 ring-1 ring-slate-300 hover:bg-slate-50 dark:ring-slate-700 dark:hover:bg-slate-800' : 'h-14 bg-emerald-600 text-lg text-white hover:bg-emerald-700',
                )}
              >
                <Phone size={i ? 16 : 20} aria-hidden /> {formatPhone(p)}
              </a>
            ))
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {formatPhone(c.phone)} · {STAGE_LABEL[c.stage]}
            </p>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <label className="text-sm font-medium" htmlFor="stage">
              Stage
            </label>
            <select id="stage" value={c.stage} onChange={(e) => setStage(e.target.value as Stage)} className={cx(inputCls, 'w-auto!')}>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium">Follow-up</div>
              <div className="text-sm text-slate-500">
                {c.followUpAt
                  ? fmtWhen(c.followUpAt, now)
                  : c.retryAt
                    ? c.stage === 'paused'
                      ? `Paused until ${fmtWhen(c.retryAt, now)}, then a new round`
                      : `Call ${nextCallNo(c)} of ${settings.maxAttempts}: ${fmtWhen(c.retryAt, now)}`
                    : 'None'}
              </div>
              {c.followUpNote && <div className="mt-1 text-sm">{c.followUpNote}</div>}
            </div>
            <div className="flex shrink-0 gap-2">
              {c.followUpAt && (
                <Button size="sm" variant="ghost" onClick={() => update({ followUpAt: undefined, followUpNote: undefined })}>
                  Clear
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setWhen(toLocalInput(c.followUpAt ? new Date(c.followUpAt) : presetDates(new Date(), defaultTime, cal)[1].at))
                  setFollowNote(c.followUpNote ?? '')
                  setEditFollow(true)
                }}
              >
                {c.followUpAt ? 'Change' : 'Set'}
              </Button>
            </div>
          </div>
          {memberOf.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {memberOf.map((l) => (
                <Badge key={l.id}>{l.name}</Badge>
              ))}
            </div>
          )}
        </Card>

        <PipelineCard
          c={c}
          settings={settings}
          now={now}
          onRequest={(outcome) => {
            setRequest((r) => ({ outcome, n: (r?.n ?? 0) + 1 }))
            requestAnimationFrame(() => logRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
          }}
        />

        {(c.stage === 'test' || c.stage === 'loom' || c.consent) && (
          <Card className="p-4">
            <PatientTest c={c} settings={settings} now={now} />
          </Card>
        )}

        <section ref={logRef} className="scroll-mt-20 space-y-3 px-1">
          {meetingSaved && <MeetingSaved c={c} now={now} onClose={() => setMeetingSaved(false)} />}
          <OutcomePanel contact={c} settings={settings} onSave={save} note={note} setNote={setNote} heading="Log a call" request={request} />
        </section>

        <Card className="space-y-3 p-4">
          <Field label="Opening detail" hint="A real detail from their website or ads, in Spanish. Said before the question to the person who decides.">
            <textarea
              value={hook}
              onChange={(e) => setHook(e.target.value)}
              onBlur={() => hook.trim() !== (c.hook ?? '') && update({ hook: hook.trim() || undefined })}
              rows={2}
              lang="es"
              placeholder="He visto que hacen implantes con financiación a 24 meses."
              className={cx(inputCls, 'resize-y')}
            />
          </Field>
          <Field label="Email">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => email.trim() !== (c.email ?? '') && update({ email: email.trim() || undefined })}
              className={inputCls}
            />
          </Field>
          <Field label="Notes">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => notes !== (c.notes ?? '') && update({ notes })}
              rows={4}
              className={cx(inputCls, 'resize-y')}
            />
          </Field>
        </Card>

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">History</h2>
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {(calls ?? []).filter((x) => !x.deleted).length === 0 && <p className="p-4 text-sm text-slate-500">No calls yet.</p>}
            {(calls ?? [])
              .filter((x) => !x.deleted)
              .map((x) => (
                <div key={x.id} className="px-4 py-3 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">
                      {OUTCOME_LABEL[x.outcome]}
                      {x.reason && ` · ${x.reason}`}
                      {x.dm && <span className="font-normal text-slate-500"> · with the person who decides</span>}
                    </span>
                    <span className="text-slate-500">{fmtWhen(x.at, now)}</span>
                  </div>
                  {x.note && <p className="mt-1 text-slate-600 dark:text-slate-300">{x.note}</p>}
                </div>
              ))}
          </Card>
        </section>

        <FileInfo c={c} className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />

        <div className="flex flex-wrap gap-2 pt-2">
          {c.stage !== 'dnc' && (
            <Button variant="danger" size="sm" onClick={() => update({ stage: 'dnc', followUpAt: undefined, retryAt: undefined })}>
              Mark do not call
            </Button>
          )}
          <Button variant="danger" size="sm" onClick={() => setConfirmErase(true)}>
            <Trash2 size={16} /> Erase contact
          </Button>
        </div>
      </div>

      <Sheet open={editFollow} onClose={() => setEditFollow(false)} title="Follow-up">
        <div className="grid grid-cols-3 gap-2">
          {presetDates(new Date(), defaultTime, cal).map((p) => (
            <button
              key={p.label}
              onClick={() => setWhen(toLocalInput(p.at))}
              className="rounded-xl px-2 py-2.5 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50 dark:ring-slate-700 dark:hover:bg-slate-800"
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
            <textarea value={followNote} onChange={(e) => setFollowNote(e.target.value)} rows={2} className={cx(inputCls, 'resize-none')} />
          </Field>
          <Button
            className="w-full"
            onClick={async () => {
              const at = fromLocalInput(when)
              if (Number.isNaN(at.getTime())) return
              await update({ followUpAt: at.toISOString(), followUpNote: followNote || undefined, retryAt: undefined })
              setEditFollow(false)
            }}
          >
            Save follow-up
          </Button>
        </div>
      </Sheet>

      <Sheet open={confirmErase} onClose={() => setConfirmErase(false)} title="Erase this contact?">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          This removes {c.company}, its notes and call notes from this device and from sync. It cannot be undone. Use it when someone asks you to delete their data.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmErase(false)}>
            Cancel
          </Button>
          <Button
            className="flex-1 !bg-red-600 !text-white"
            onClick={async () => {
              await eraseContact(c)
              setConfirmErase(false)
              history.back()
            }}
          >
            Erase
          </Button>
        </div>
      </Sheet>
    </>
  )
}
