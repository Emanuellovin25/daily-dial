import { useEffect, useState, useSyncExternalStore } from 'react'
import { CalendarPlus, Download, Plus, Trash2, X } from 'lucide-react'
import Papa from 'papaparse'
import { db, save, updateSettings } from '../db'
import { ensurePlan } from '../lib/actions'
import { addDays, dayKey, fmtDate, fmtDay, fromKey, iso, uid, weekday } from '../lib/dates'
import { calOf } from '../lib/calendar'
import { parseValue } from '../lib/pipeline'
import { fitNote } from '../lib/queue'
import { SCRIPT_KEYS, SCRIPT_NAME, baseScript, ownScripts } from '../lib/scripts'
import { KINDS as LIST_KINDS } from '../lib/importer'
import { download, sessionsIcs } from '../lib/ics'
import { upgradeLocal } from '../lib/migrate'
import { currentEmail, getSyncState, sendCode, signOut, subscribeSync, syncConfigured, syncNow, verifyCode } from '../lib/sync'
import { KIND_LABEL, STAGE_LABEL, type Kind, type ListKind, type NewOrder, type ScriptKey, type SessionSlot, type Settings as S } from '../types'
import { Button, Card, Field, PageHeader, Sheet, cx, inputCls, useSettings, useToast } from '../components/ui'

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

function Num({ label, hint, value, min, max, step = 1, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step?: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div>
        <div className="text-[15px] font-medium">{label}</div>
        {hint && <div className="text-xs text-slate-500">{hint}</div>}
      </div>
      <div className="flex items-center gap-1">
        <button aria-label={`Less ${label}`} onClick={() => onChange(Math.max(min, value - step))} className="h-9 w-9 rounded-lg ring-1 ring-slate-300 dark:ring-slate-700">
          −
        </button>
        <input
          type="number"
          inputMode="numeric"
          value={value}
          min={min}
          max={max}
          aria-label={label}
          onChange={(e) => {
            const n = Number(e.target.value)
            if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
          }}
          className="h-9 w-14 rounded-lg border border-slate-300 bg-transparent text-center dark:border-slate-700"
        />
        <button aria-label={`More ${label}`} onClick={() => onChange(Math.min(max, value + step))} className="h-9 w-9 rounded-lg ring-1 ring-slate-300 dark:ring-slate-700">
          +
        </button>
      </div>
    </div>
  )
}

export default function Settings() {
  const s = useSettings()
  const toast = useToast()
  const [eraseAll, setEraseAll] = useState(false)
  const [kind, setKind] = useState<ListKind>('clinic')

  const update = (patch: Partial<S>) => updateSettings(patch)

  const setSlot = (slot: SessionSlot) => update({ slots: s.slots.map((x) => (x.id === slot.id ? slot : x)) })

  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-5 px-4 pb-10">
        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Every calling day</h2>
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            <Num label="Calls per day" hint="Follow-ups and tries first, then new contacts" value={s.dailyTarget} min={1} max={400} step={10} onChange={(n) => update({ dailyTarget: n })} />
            <Num label="New contacts per day" hint="Part of the calls per day" value={s.dailyNew} min={0} max={200} step={5} onChange={(n) => update({ dailyNew: n })} />
            {fitNote(s.dailyTarget, s.dailyNew, s.maxAttempts) && (
              <p className="px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{fitNote(s.dailyTarget, s.dailyNew, s.maxAttempts)}</p>
            )}
            <Num label="Calls per round" hint="Unanswered calls before a pause" value={s.maxAttempts} min={1} max={10} onChange={(n) => update({ maxAttempts: n })} />
            <Num label="Pause after a round" hint="Days before a new round starts" value={s.pauseDays} min={7} max={365} step={10} onChange={(n) => update({ pauseDays: n })} />
            <Num label="Value of a client" hint="€ a month, for the pipeline. Each contact can have its own." value={s.dealValue} min={0} max={100000} step={100} onChange={(n) => update({ dealValue: n })} />
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <label htmlFor="order" className="text-[15px] font-medium">
                Pick new contacts
              </label>
              <select id="order" value={s.newOrder} onChange={(e) => update({ newOrder: e.target.value as NewOrder })} className={cx(inputCls, 'w-auto!')}>
                <option value="file">In file order</option>
                <option value="best">Best first (tier, reviews)</option>
                <option value="random">Random</option>
              </select>
            </div>
          </Card>
          <p className="mt-1.5 px-1 text-xs text-slate-500">
            A round is up to {s.maxAttempts} calls over two weeks: the next calling day, then every other one. Calls 1, 3 and 5 go in the morning, 2 and 4 in the afternoon.
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={async () => {
              await ensurePlan(new Date(), {})
              toast("Today's list rebuilt")
            }}
          >
            Rebuild today's list with these settings
          </Button>
        </section>

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Calling sessions</h2>
          <p className="mb-2 px-1 text-xs text-slate-500">Times are Spain's. The days you pick here are your calling days; on other days nothing new is planned.</p>
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {s.slots.map((slot) => (
              <div key={slot.id} className="space-y-3 px-4 py-3">
                <div className="flex gap-1.5" role="group" aria-label="Days">
                  {DAY_ORDER.map((d) => {
                    const on = slot.days.includes(d)
                    return (
                      <button
                        key={d}
                        aria-pressed={on}
                        aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}
                        onClick={() => setSlot({ ...slot, days: on ? slot.days.filter((x) => x !== d) : [...slot.days, d] })}
                        className={cx(
                          'h-9 w-9 rounded-full text-sm font-semibold ring-1',
                          on ? 'bg-emerald-600 text-white ring-emerald-600' : 'ring-slate-300 dark:ring-slate-700',
                        )}
                      >
                        {DAY_LETTERS[d]}
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-end gap-2">
                  <Field label="Start">
                    <input type="time" value={slot.start} onChange={(e) => setSlot({ ...slot, start: e.target.value })} className={inputCls} />
                  </Field>
                  <Field label="Length">
                    <select value={slot.minutes} onChange={(e) => setSlot({ ...slot, minutes: Number(e.target.value) })} className={inputCls}>
                      {[30, 45, 60, 90, 120, 180].map((m) => (
                        <option key={m} value={m}>
                          {m < 60 ? `${m} min` : `${m / 60} h`}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button aria-label="Remove session" onClick={() => update({ slots: s.slots.filter((x) => x.id !== slot.id) })} className="mb-1 rounded-lg p-2.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                    <Trash2 size={18} />
                  </button>
                </div>
              </div>
            ))}
            <button onClick={() => update({ slots: [...s.slots, { id: uid(), days: [2, 3, 4, 5], start: '16:30', minutes: 60 }] })} className="flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
              <Plus size={16} /> Add a session
            </button>
          </Card>
          <Button variant="secondary" className="mt-3 w-full" disabled={!s.slots.length} onClick={() => download('calling-sessions.ics', sessionsIcs(s.slots, location.origin + import.meta.env.BASE_URL, s.holidays))}>
            <CalendarPlus size={18} /> Add sessions to my calendar
          </Button>
          <p className="mt-1.5 px-1 text-xs text-slate-500">Downloads a calendar file with repeating events and a 10-minute reminder. Open it on your phone to add it. Download it again if you change the times.</p>
        </section>

        <Holidays value={s.holidays} days={calOf(s).days} onChange={(holidays) => update({ holidays })} />

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">On the call</h2>
          <Card className="space-y-4 p-4">
            <div className="grid grid-cols-2 gap-3">
              <TextSetting label="Your name" value={s.me ?? ''} onSave={(me) => update({ me })} />
              <TextSetting label="Your company" value={s.company ?? ''} onSave={(company) => update({ company })} />
            </div>
            <p className="text-xs text-slate-500">Said at the start of every call, with the fact that it is a sales call and that they can ask you not to call again.</p>
            <ChipsField value={s.chips} onSave={(chips) => update({ chips })} />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={s.autoCopy} onChange={(e) => update({ autoCopy: e.target.checked })} className="mt-0.5 h-4 w-4" />
              <span>
                On a computer, copy the next number after each call
                <span className="block text-xs text-slate-500">Ready to paste into your phone app or softphone.</span>
              </span>
            </label>
          </Card>
        </section>

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Scripts</h2>
          <div className="mb-2 flex gap-2" role="group" aria-label="Scripts for">
            {LIST_KINDS.map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cx(
                  'min-h-11 flex-1 rounded-xl px-3 text-sm font-medium ring-1',
                  kind === k ? 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900 dark:ring-white' : 'bg-white ring-slate-300 dark:bg-slate-900 dark:ring-slate-700',
                )}
              >
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {kind !== 'clinic' && (
              <div className="grid grid-cols-2 gap-3 p-4">
                <TextSetting key={`co-${kind}`} label="Company said" value={s.companyBy?.[kind] ?? ''} placeholder={s.company || 'Same as above'} onSave={(v) => update({ companyBy: { ...s.companyBy, [kind]: v || undefined } })} />
                <TextSetting
                  key={`deal-${kind}`}
                  label="Client value, € a month"
                  value={s.dealValueBy?.[kind] === undefined ? '' : String(s.dealValueBy[kind])}
                  placeholder={String(s.dealValue)}
                  inputMode="numeric"
                  onSave={(v) => {
                    const n = parseValue(v)
                    if (n === null) toast('Write a sum in euros, like 649.')
                    else update({ dealValueBy: { ...s.dealValueBy, [kind]: n } })
                  }}
                />
              </div>
            )}
            {SCRIPT_KEYS.map((k) => (
              <ScriptSetting
                key={`${kind}-${k}`}
                k={k}
                base={baseScript(k, kind)}
                value={ownScripts(s, kind)[k] ?? ''}
                onSave={(v) => {
                  const own = { ...ownScripts(s, kind), [k]: v || undefined }
                  update(kind === 'clinic' ? { scripts: own } : { scriptsBy: { ...s.scriptsBy, [kind]: own } })
                }}
              />
            ))}
            <div className="p-4">
              <ScriptField value={s.opener ?? ''} onSave={(opener) => update({ opener })} />
            </div>
          </Card>
          <p className="mt-1.5 px-1 text-xs text-slate-500">
            The call screen picks the opener for where the contact is: first call, next call of the round, a promised call-back, or after the Loom. Words in braces are filled in: {'{me}'}, {'{company}'}, {'{person}'}, {'{last}'}, {'{day1}'}, {'{day2}'}, {'{loom}'}.
          </p>
        </section>

        <SyncSection />

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Your data</h2>
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            <button className="flex w-full items-center gap-2 px-4 py-3 text-left text-[15px]" onClick={exportCsv}>
              <Download size={18} aria-hidden /> Export contacts as CSV
            </button>
            <button className="flex w-full items-center gap-2 px-4 py-3 text-left text-[15px]" onClick={exportBackup}>
              <Download size={18} aria-hidden /> Download full backup (JSON)
            </button>
            <label className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-[15px]">
              <Plus size={18} aria-hidden /> Restore a backup
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  try {
                    const n = await restoreBackup(await f.text())
                    toast(`Restored ${n.toLocaleString('en-GB')} records`)
                  } catch (err) {
                    toast(`Could not restore: ${err instanceof Error ? err.message : err}`)
                  }
                }}
              />
            </label>
            <button className="flex w-full items-center gap-2 px-4 py-3 text-left text-[15px] text-red-700 dark:text-red-400" onClick={() => setEraseAll(true)}>
              <Trash2 size={18} aria-hidden /> Erase everything on this device
            </button>
          </Card>
          <Field label="Country code for numbers without one" hint="34 for Spain">
            <input value={s.countryCode} onChange={(e) => update({ countryCode: e.target.value.replace(/\D/g, '').slice(0, 3) || '34' })} inputMode="numeric" className={cx(inputCls, 'mt-3 w-24!')} />
          </Field>
        </section>
      </div>

      <Sheet open={eraseAll} onClose={() => setEraseAll(false)} title="Erase everything?">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Deletes all lists, contacts, calls and settings from this device. Data already synced stays in your Supabase account; sign out first if you only want to clear this device. Download a backup first if unsure.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setEraseAll(false)}>
            Cancel
          </Button>
          <Button
            className="flex-1 !bg-red-600 !text-white"
            onClick={async () => {
              await signOut()
              await db.delete()
              location.reload()
            }}
          >
            Erase
          </Button>
        </div>
      </Sheet>
    </>
  )
}

function TextSetting({ label, value, placeholder, inputMode, onSave }: { label: string; value: string; placeholder?: string; inputMode?: 'numeric'; onSave: (s: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <Field label={label}>
      <input value={v} placeholder={placeholder} inputMode={inputMode} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value && onSave(v.trim())} className={inputCls} />
    </Field>
  )
}

/** One script, in Spanish. Empty means the built-in text. */
function ScriptSetting({ k, base, value, onSave }: { k: ScriptKey; base: string; value: string; onSave: (s: string) => void }) {
  const shown = value.trim() || base
  const [v, setV] = useState(shown)
  useEffect(() => setV(shown), [shown])
  const commit = () => {
    const t = v.trim()
    if (t === shown) return
    onSave(t === base || !t ? '' : t)
  }
  return (
    <details className="group">
      <summary className="flex cursor-pointer items-center justify-between gap-2 px-4 py-3 text-[15px]">
        <span>{SCRIPT_NAME[k]}</span>
        {value.trim() && value.trim() !== base && <span className="text-xs text-slate-500">Edited</span>}
      </summary>
      <div className="space-y-2 px-4 pb-4">
        <textarea aria-label={SCRIPT_NAME[k]} lang="es" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} rows={5} className={cx(inputCls, 'resize-y')} />
        {value.trim() && value.trim() !== base && (
          <button onClick={() => onSave('')} className="text-xs font-medium text-slate-500 underline underline-offset-2">
            Back to the original
          </button>
        )}
      </div>
    </details>
  )
}

/** Quick notes, one per line. */
function ChipsField({ value, onSave }: { value: string[]; onSave: (s: string[]) => void }) {
  const text = value.join('\n')
  const [v, setV] = useState(text)
  useEffect(() => setV(text), [text])
  return (
    <Field label="Quick notes" hint="One per line. A tap adds it to the call note.">
      <textarea
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          const list = [...new Set(v.split('\n').map((x) => x.trim()).filter(Boolean))]
          if (list.join('\n') !== text) onSave(list)
        }}
        rows={5}
        className={cx(inputCls, 'resize-y')}
      />
    </Field>
  )
}

function ScriptField({ value, onSave }: { value: string; onSave: (s: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <Field label="Your extra script" hint="Shown folded on the call screen. A list's own script shows there too.">
      <textarea value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} rows={6} className={cx(inputCls, 'resize-y')} />
    </Field>
  )
}

function SyncSection() {
  const state = useSyncExternalStore(subscribeSync, getSyncState)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [me, setMe] = useState<string | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    currentEmail().then(setMe)
  }, [state.status])

  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sync between phone and laptop</h2>
      <Card className="space-y-3 p-4">
        {!syncConfigured && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Sync is not set up in this build, so data stays on this device. Use backups to move data, or set up Supabase as described in the README.
          </p>
        )}
        {syncConfigured && me && (
          <>
            <div className="text-sm">
              Signed in as <span className="font-medium">{me}</span>
            </div>
            <div className="text-sm text-slate-500">
              {state.status === 'syncing' && 'Syncing…'}
              {state.status === 'idle' && `Up to date${state.lastAt ? ` · ${new Date(state.lastAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}`}
              {state.status === 'error' && <span className="text-red-700 dark:text-red-400">Sync error: {state.error}</span>}
              {!!state.pending && state.status !== 'idle' && ` · ${state.pending} changes waiting`}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => syncNow()}>
                Sync now
              </Button>
              <Button size="sm" variant="ghost" onClick={() => signOut().then(() => setMe(null))}>
                Sign out
              </Button>
            </div>
          </>
        )}
        {syncConfigured && !me && (
          <>
            <p className="text-sm text-slate-600 dark:text-slate-300">Sign in with the same email on each device. We email you a 6-digit code.</p>
            {!sent ? (
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setErr('')
                  try {
                    await sendCode(email.trim())
                    setSent(true)
                  } catch (x) {
                    setErr(x instanceof Error ? x.message : String(x))
                  }
                }}
              >
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Email" className={inputCls} />
                <Button type="submit">Send code</Button>
              </form>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setErr('')
                  try {
                    await verifyCode(email.trim(), code.trim())
                    setMe(await currentEmail())
                    syncNow()
                  } catch (x) {
                    setErr(x instanceof Error ? x.message : String(x))
                  }
                }}
              >
                <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code from email" aria-label="Code" className={inputCls} />
                <Button type="submit">Sign in</Button>
              </form>
            )}
            {err && <p className="text-sm text-red-700 dark:text-red-400">{err}</p>}
          </>
        )}
      </Card>
    </section>
  )
}

async function exportCsv() {
  const [contacts, lists] = await Promise.all([db.contacts.toArray(), db.lists.toArray()])
  const names = new Map(lists.map((l) => [l.id, l.name]))
  const rows = contacts
    .filter((c) => !c.deleted)
    .map((c) => ({
      Company: c.company,
      Person: c.person ?? '',
      Phone: c.phone,
      'Other phones': (c.phones ?? []).join('; '),
      Email: c.email ?? '',
      Website: c.website ?? '',
      Area: c.area ?? '',
      Stage: STAGE_LABEL[c.stage],
      Calls: c.attempts,
      'Last call': c.lastCallAt ?? '',
      'Follow-up': c.followUpAt ?? '',
      Notes: c.notes ?? '',
      'Opening detail': c.hook ?? '',
      'Test agreed': c.consent ? `${c.consent.at} · ${c.consent.who} · ${c.consent.channel} ${c.consent.to}` : '',
      Lists: c.listIds.map((l) => names.get(l) ?? '').join('; '),
    }))
  // Leading = + - @ would run as formulas in Excel; prefix them.
  const safe = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^[=+\-@]/.test(v) && k !== 'Phone' && k !== 'Other phones' ? `'${v}` : v])))
  download(`daily-dial-contacts-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + Papa.unparse(safe), 'text/csv')
}

const KINDS: Kind[] = ['lists', 'contacts', 'calls', 'plans', 'settings', 'sessions']

async function exportBackup() {
  const out: Record<string, unknown> = { app: 'daily-dial', version: 1, exportedAt: iso() }
  for (const k of KINDS) out[k] = await db.table(k).toArray()
  download(`daily-dial-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out), 'application/json')
}

async function restoreBackup(text: string) {
  const data = JSON.parse(text)
  if (data?.app !== 'daily-dial') throw new Error('Not a Daily Dial backup')
  let n = 0
  for (const k of KINDS) {
    const rows = Array.isArray(data[k]) ? data[k].filter((r: unknown) => r && typeof (r as { id?: unknown }).id === 'string') : []
    for (let i = 0; i < rows.length; i += 2000) await save(k, rows.slice(i, i + 2000))
    n += rows.length
  }
  await upgradeLocal()
  return n
}

/** Days off: Spain's national holidays come preset; regional and local ones can be added. */
function Holidays({ value, days, onChange }: { value: string[]; days: number[]; onChange: (v: string[]) => void }) {
  const [day, setDay] = useState('')
  const [all, setAll] = useState(false)
  const today = dayKey()
  const inAYear = dayKey(addDays(new Date(), 365))
  const sorted = value.filter((d) => d >= today).sort()
  // Only the next 12 months on your calling days matter now; the rest stay stored.
  const upcoming = all ? sorted : sorted.filter((d) => d < inAYear && days.includes(weekday(fromKey(d, '12:00'))))
  const add = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    onChange([...new Set([...value, day])].sort())
    setDay('')
  }
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Days off</h2>
      <Card className="p-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">No calls are planned on these days. Spain's national holidays are in; add your region's and your own.</p>
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Upcoming days off">
          {upcoming.map((d) => (
            <li key={d} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 py-1 pl-2.5 pr-1 text-sm dark:bg-slate-800">
              {fmtDate(fromKey(d, '12:00'), { weekday: 'short', day: 'numeric', month: 'short', year: all ? 'numeric' : undefined })}
              <button
                aria-label={`Remove ${fmtDay(d)}`}
                onClick={() => onChange(value.filter((x) => x !== d))}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
          {!upcoming.length && <li className="text-sm text-slate-500">None coming up.</li>}
        </ul>
        {sorted.length > upcoming.length && (
          <button onClick={() => setAll(true)} className="mt-2 text-left text-sm font-medium text-slate-600 underline-offset-2 hover:underline dark:text-slate-400">
            Show all {sorted.length}, including weekends and later years
          </button>
        )}
        <div className="mt-3 flex items-end gap-2">
          <Field label="Add a day off">
            <input type="date" value={day} min={today} onChange={(e) => setDay(e.target.value)} className={inputCls} />
          </Field>
          <Button variant="secondary" disabled={!day} onClick={add} className="mb-px">
            Add
          </Button>
        </div>
      </Card>
    </section>
  )
}
