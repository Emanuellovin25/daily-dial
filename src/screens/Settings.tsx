import { useEffect, useState, useSyncExternalStore } from 'react'
import { CalendarPlus, Download, Plus, Trash2 } from 'lucide-react'
import Papa from 'papaparse'
import { db, getSettings, save, saveOne } from '../db'
import { ensurePlan } from '../lib/actions'
import { dayKey, iso, uid } from '../lib/dates'
import { download, sessionsIcs } from '../lib/ics'
import { currentEmail, getSyncState, sendCode, signOut, subscribeSync, syncConfigured, syncNow, verifyCode } from '../lib/sync'
import { STAGE_LABEL, type Kind, type NewOrder, type SessionSlot, type Settings as S } from '../types'
import { Button, Card, Field, PageHeader, Sheet, cx, inputCls, useSettings, useToast } from '../components/ui'

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

function Num({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div>
        <div className="text-[15px] font-medium">{label}</div>
        {hint && <div className="text-xs text-slate-500">{hint}</div>}
      </div>
      <div className="flex items-center gap-1">
        <button aria-label={`Less ${label}`} onClick={() => onChange(Math.max(min, value - 1))} className="h-9 w-9 rounded-lg ring-1 ring-slate-300 dark:ring-slate-700">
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
        <button aria-label={`More ${label}`} onClick={() => onChange(Math.min(max, value + 1))} className="h-9 w-9 rounded-lg ring-1 ring-slate-300 dark:ring-slate-700">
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

  const update = async (patch: Partial<S>) => {
    const cur = await getSettings()
    await saveOne('settings', { ...cur, ...patch })
  }

  const setSlot = (slot: SessionSlot) => update({ slots: s.slots.map((x) => (x.id === slot.id ? slot : x)) })

  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-5 px-4 pb-10">
        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Daily target</h2>
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            <Num label="Calls per day" hint="Follow-ups count first, new contacts fill the rest" value={s.dailyTarget} min={1} max={300} onChange={(n) => update({ dailyTarget: n })} />
            <Num label="Tries per contact" hint="After this many unanswered calls, it is closed" value={s.maxAttempts} min={1} max={10} onChange={(n) => update({ maxAttempts: n })} />
            <Num label="Days between tries" hint="Working days" value={s.retryGapDays} min={1} max={30} onChange={(n) => update({ retryGapDays: n })} />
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
          <Button
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={async () => {
              await ensurePlan(new Date(), { listFilter: (await db.plans.get(dayKey()))?.listFilter ?? null })
              toast("Today's list rebuilt")
            }}
          >
            Rebuild today's list with these settings
          </Button>
        </section>

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Calling sessions</h2>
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
            <button onClick={() => update({ slots: [...s.slots, { id: uid(), days: [1, 2, 3, 4, 5], start: '16:30', minutes: 60 }] })} className="flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
              <Plus size={16} /> Add a session
            </button>
          </Card>
          <Button variant="secondary" className="mt-3 w-full" disabled={!s.slots.length} onClick={() => download('calling-sessions.ics', sessionsIcs(s.slots, location.origin + import.meta.env.BASE_URL))}>
            <CalendarPlus size={18} /> Add sessions to my calendar
          </Button>
          <p className="mt-1.5 px-1 text-xs text-slate-500">Downloads a calendar file with repeating events and a 10-minute reminder. Open it on your phone to add it. Download it again if you change the times.</p>
        </section>

        <section>
          <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Default script</h2>
          <Card className="p-4">
            <ScriptField value={s.opener ?? ''} onSave={(opener) => update({ opener })} />
          </Card>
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

function ScriptField({ value, onSave }: { value: string; onSave: (s: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <Field label="Shown during calls when the list has no script of its own">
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
      Website: c.website ?? '',
      Area: c.area ?? '',
      Stage: STAGE_LABEL[c.stage],
      Calls: c.attempts,
      'Last call': c.lastCallAt ?? '',
      'Follow-up': c.followUpAt ?? '',
      Notes: c.notes ?? '',
      Lists: c.listIds.map((l) => names.get(l) ?? '').join('; '),
    }))
  // Leading = + - @ would run as formulas in Excel; prefix them.
  const safe = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^[=+\-@]/.test(v) && k !== 'Phone' ? `'${v}` : v])))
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
  return n
}
