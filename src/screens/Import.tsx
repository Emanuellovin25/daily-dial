import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { FileSpreadsheet } from 'lucide-react'
import { db } from '../db'
import { freeListName, importRows } from '../lib/actions'
import { FIELD_LABEL, KINDS, leadSheets, mapRows, norm, readFile, type Field, type LeadSheet, type ParsedRow } from '../lib/importer'
import { KIND_LABEL, type ListKind } from '../types'
import { Button, Card, Field as FormField, PageHeader, cx, go, inputCls, useSettings } from '../components/ui'

const FIELDS = Object.keys(FIELD_LABEL) as Field[]
/** Shown in the one-line summary of what was matched. */
const MAIN: Field[] = ['company', 'person', 'phone', 'phone2', 'area', 'website', 'email', 'reviews']

interface Entry extends LeadSheet {
  name: string
}

interface Result {
  name: string
  added: number
  merged: number
  dupesInFile: number
  refused: number
  noPhone: number
  badPhone: number
}

const n = (x: number) => x.toLocaleString('en-GB')
const baseName = (f: string) => f.replace(/\.(csv|xlsx|txt)$/i, '').replace(/[\s_-]+/g, ' ').trim()
/** Sheets with the same column titles share one set of choices. */
const layout = (e: LeadSheet) => e.headers.map(norm).join('|')

export default function Import() {
  const settings = useSettings()
  const lists = useLiveQuery(() => db.lists.toArray().then((l) => l.filter((x) => !x.deleted).map((x) => x.name)), [])
  const [entries, setEntries] = useState<Entry[]>([])
  const [skippedFiles, setSkippedFiles] = useState<string[]>([])
  const [mode, setMode] = useState<'one' | 'each'>('each')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result[] | null>(null)

  const onPick = async (picked: FileList | null) => {
    if (!picked?.length) return
    setError('')
    setEntries([])
    setSkippedFiles([])
    const found: Entry[] = []
    const empty: string[] = []
    const failed: string[] = []
    const files = Array.from(picked)
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `Reading ${i + 1} of ${files.length}: ${f.name}…` : 'Reading the file…')
      try {
        const sheets = leadSheets(f.name, await readFile(f), settings.countryCode)
        const used = sheets.filter((s) => s.use).length
        if (!sheets.length) empty.push(f.name)
        found.push(...sheets.map((s) => ({ ...s, name: used > 1 || !s.use ? `${baseName(f.name)} · ${s.sheet}` : baseName(f.name) })))
      } catch (e) {
        failed.push(e instanceof Error ? e.message : String(e))
      }
    }
    setEntries(found)
    setSkippedFiles(empty)
    setError(failed.join(' '))
    setMode('each')
    setName('')
    setBusy('')
  }

  const patch = (i: number, p: Partial<Entry>) => setEntries((all) => all.map((e, j) => (j === i ? { ...e, ...p } : e)))
  const setField = (key: string, col: number, f: Field) =>
    setEntries((all) =>
      all.map((e) => {
        if (layout(e) !== key) return e
        const mapping = e.mapping.map((m, i) => (i === col ? f : m))
        return { ...e, mapping, ready: mapRows(e.headers, e.rows, mapping, settings.countryCode).rows.length }
      }),
    )

  const used = entries.filter((e) => e.use)
  const layouts = [...new Map(used.map((e) => [layout(e), e])).entries()]
  const missing = used.filter((e) => !e.mapping.includes('phone'))
  const oneList = mode === 'one' && used.length > 1
  const total = used.reduce((t, e) => t + e.ready, 0)

  const run = async () => {
    setError('')
    try {
      const out: Result[] = []
      const taken = [...(lists ?? [])]
      const add = async (wanted: string, source: string, kind: ListKind, parts: Entry[]) => {
        const listName = freeListName(wanted, taken)
        taken.push(listName)
        setBusy(`Importing ${listName}…`)
        // Lets the message above show before the work starts.
        await new Promise((r) => setTimeout(r, 30))
        let rows: ParsedRow[] = []
        let noPhone = 0
        let badPhone = 0
        for (const e of parts) {
          const r = mapRows(e.headers, e.rows, e.mapping, settings.countryCode)
          rows = rows.concat(r.rows)
          noPhone += r.noPhone
          badPhone += r.badPhone
        }
        const res = await importRows(listName, source, rows, kind)
        out.push({ name: listName, added: res.added, merged: res.merged, dupesInFile: res.dupesInFile, refused: res.refused, noPhone, badPhone })
      }
      if (oneList) await add(name.trim() || 'Imported list', [...new Set(used.map((e) => e.file))].join(', '), used[0].kind, used)
      else for (const e of used) await add(e.name.trim() || baseName(e.file), e.file, e.kind, [e])
      setResult(out)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  if (result) {
    return (
      <>
        <PageHeader title="Imported" back />
        <div className="space-y-3 px-4 pb-6">
          {result.map((r) => (
            <Card key={r.name} className="p-4">
              <h2 className="font-semibold">{r.name}</h2>
              <ul className="mt-2 space-y-0.5 text-sm text-slate-600 dark:text-slate-300">
                <li>{n(r.added)} new contacts</li>
                {r.merged > 0 && <li>{n(r.merged)} already in another list (linked, not duplicated)</li>}
                {r.dupesInFile > 0 && <li>{n(r.dupesInFile)} rows with a number already in this list, merged</li>}
                {r.refused > 0 && <li>{n(r.refused)} asked not to be called: they stay blocked</li>}
                {r.noPhone > 0 && <li>{n(r.noPhone)} rows skipped: no phone number</li>}
                {r.badPhone > 0 && <li>{n(r.badPhone)} rows skipped: the number is not a Spanish one</li>}
              </ul>
            </Card>
          ))}
          <Button className="w-full" onClick={() => go('')}>
            Go to Today
          </Button>
          <Button variant="secondary" className="w-full" onClick={() => go('lists')}>
            See lists
          </Button>
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader title="Import contacts" back />
      <div className="space-y-4 px-4 pb-8">
        <Card className="p-4">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-4 py-8 text-center focus-within:border-emerald-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50">
            <FileSpreadsheet size={28} className="text-slate-400" aria-hidden />
            <span className="font-medium">{entries.length ? 'Choose other files' : 'Choose CSV or Excel files'}</span>
            <span className="text-sm text-slate-500">You can pick several at once. Sheets with leads are found for you.</span>
            <input
              type="file"
              multiple
              accept=".csv,.xlsx,.txt,.numbers,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(e) => onPick(e.target.files)}
            />
          </label>
          <div aria-live="polite">{busy && <p className="mt-3 text-sm text-slate-500">{busy}</p>}</div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
          {skippedFiles.length > 0 && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">No leads with a phone number in {skippedFiles.join(', ')}.</p>}
        </Card>

        {entries.length > 0 && (
          <>
            <section>
              <h2 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Lists found · {n(entries.length)}</h2>
              <Card className="divide-y divide-slate-100 dark:divide-slate-800">
                {entries.map((e, i) => (
                  <div key={`${e.file}-${e.sheet}-${i}`} className="space-y-2 px-4 py-3">
                    <label className="flex items-start gap-3">
                      <input type="checkbox" checked={e.use} onChange={(x) => patch(i, { use: x.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-600" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium [overflow-wrap:anywhere]">{e.name}</span>
                        <span className="block text-sm text-slate-500">
                          {n(e.ready)} with a phone number{e.why ? ` · ${e.why}` : ''}
                        </span>
                      </span>
                    </label>
                    {e.use && !oneList && (
                      <div className="grid grid-cols-[1fr_auto] gap-2 pl-8">
                        <input value={e.name} onChange={(x) => patch(i, { name: x.target.value })} aria-label="List name" className={cx(inputCls, 'py-2')} />
                        <KindSelect value={e.kind} onChange={(kind) => patch(i, { kind })} />
                      </div>
                    )}
                  </div>
                ))}
              </Card>
              <p className="mt-1.5 px-1 text-xs text-slate-500">Clinics, contractors and partners each get their own call script.</p>
            </section>

            {used.length > 1 && (
              <fieldset className="space-y-2">
                <legend className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Save as</legend>
                {(
                  [
                    ['each', `${used.length} separate lists`],
                    ['one', 'One list with everything'],
                  ] as const
                ).map(([v, label]) => (
                  <label key={v} className="flex items-center gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
                    <input type="radio" name="mode" checked={mode === v} onChange={() => setMode(v)} className="h-4 w-4 accent-emerald-600" />
                    {label}
                  </label>
                ))}
                {oneList && (
                  <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                    <FormField label="List name">
                      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dental clinics" className={inputCls} />
                    </FormField>
                    <KindSelect value={used[0].kind} onChange={(kind) => setEntries((all) => all.map((e) => (e.use ? { ...e, kind } : e)))} />
                  </div>
                )}
              </fieldset>
            )}

            {layouts.map(([key, e]) => (
              <Columns key={key} entry={e} several={layouts.length > 1} onField={(col, f) => setField(key, col, f)} />
            ))}

            {missing.length > 0 && <p className="text-sm text-red-700 dark:text-red-400">Pick which column holds the phone number.</p>}
            <Button size="lg" className="w-full" disabled={!used.length || missing.length > 0 || !!busy} onClick={run}>
              {busy ? busy : `Import ${n(total)} contacts`}
            </Button>
          </>
        )}
      </div>
    </>
  )
}

function KindSelect({ value, onChange }: { value: ListKind; onChange: (k: ListKind) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as ListKind)} aria-label="Who is in this list" className={cx(inputCls, 'w-auto! py-2')}>
      {KINDS.map((k) => (
        <option key={k} value={k}>
          {KIND_LABEL[k]}
        </option>
      ))}
    </select>
  )
}

/** What each column became, in one line; open it to change something. */
function Columns({ entry: e, several, onField }: { entry: LeadSheet; several: boolean; onField: (col: number, f: Field) => void }) {
  const matched = MAIN.map((f) => {
    const from = e.headers.filter((_, i) => e.mapping[i] === f)
    return from.length ? `${FIELD_LABEL[f]}: ${from.join(', ')}` : null
  }).filter(Boolean)
  return (
    <details open={!e.mapping.includes('phone') || !e.mapping.includes('company') || undefined} className="rounded-2xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <summary className="cursor-pointer px-4 py-3 text-sm">
        <span className="font-medium">Columns{several ? ` in ${baseName(e.file)}` : ''}</span>
        <span className="mt-1 block text-slate-500 [overflow-wrap:anywhere]">{matched.join(' · ')}</span>
      </summary>
      <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
        {e.headers.map((h, i) => {
          const sample = e.rows
            .slice(0, 40)
            .map((r) => (r[i] instanceof Date ? (r[i] as Date).toISOString().slice(0, 10) : String(r[i] ?? '')))
            .filter(Boolean)
            .slice(0, 3)
            .join(' · ')
          return (
            <div key={i} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{h || `Column ${i + 1}`}</div>
                <div className="truncate text-xs text-slate-500">{sample || 'empty'}</div>
              </div>
              <select
                value={e.mapping[i]}
                aria-label={`Use column ${h || i + 1} as`}
                onChange={(x) => onField(i, x.target.value as Field)}
                className={cx(inputCls, 'w-40! shrink-0 py-1.5 text-sm', e.mapping[i] === 'skip' && 'text-slate-400')}
              >
                {FIELDS.map((f) => (
                  <option key={f} value={f}>
                    {FIELD_LABEL[f]}
                  </option>
                ))}
              </select>
            </div>
          )
        })}
      </div>
    </details>
  )
}
