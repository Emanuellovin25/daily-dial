import { useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { importRows } from '../lib/actions'
import { FIELD_LABEL, findHeaderRow, guessMapping, mapRows, norm, readFile, type Field, type ParsedRow } from '../lib/importer'
import { Button, Card, Field as FormField, PageHeader, cx, go, inputCls, useSettings } from '../components/ui'

interface Loaded {
  file: File
  sheets: { sheet: string; data: unknown[][] }[]
  sheet: number
}

const FIELDS = Object.keys(FIELD_LABEL) as Field[]

function split(l: Loaded) {
  const data = l.sheets[l.sheet]?.data ?? []
  const h = findHeaderRow(data)
  return { headers: (data[h] ?? []).map((x) => String(x ?? '').trim()), rows: data.slice(h + 1) }
}

const baseName = (n: string) => n.replace(/\.(csv|xlsx|txt)$/i, '').replace(/[_-]+/g, ' ').trim()

export default function Import() {
  const settings = useSettings()
  const [files, setFiles] = useState<Loaded[]>([])
  const [mapping, setMapping] = useState<Field[]>([])
  const [mode, setMode] = useState<'one' | 'each'>('each')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ name: string; added: number; merged: number; dupesInFile: number; noPhone: number }[] | null>(null)

  const onPick = async (list: FileList | null) => {
    if (!list?.length) return
    setError('')
    setBusy('Reading files…')
    try {
      const loaded: Loaded[] = []
      for (const f of Array.from(list)) loaded.push({ file: f, sheets: await readFile(f), sheet: 0 })
      setFiles(loaded)
      const { headers } = split(loaded[0])
      setMapping(guessMapping(headers))
      setMode(loaded.length > 1 ? 'one' : 'each')
      setName(loaded.length > 1 ? '' : baseName(loaded[0].file.name))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  const first = files[0] ? split(files[0]) : null
  const phoneMapped = mapping.includes('phone')

  /** The mapping set on the first file is reused on the others by column title; unknown titles are guessed. */
  const mappingFor = (headers: string[]): Field[] => {
    if (!first) return guessMapping(headers)
    const byTitle = new Map(first.headers.map((h, i) => [norm(h), mapping[i]]))
    const guessed = guessMapping(headers)
    return headers.map((h, i) => byTitle.get(norm(h)) ?? guessed[i])
  }

  const run = async () => {
    setBusy('Importing…')
    setError('')
    try {
      const out: NonNullable<typeof result> = []
      if (mode === 'one') {
        let all: ParsedRow[] = []
        let noPhone = 0
        for (const f of files) {
          const { headers, rows } = split(f)
          const r = mapRows(headers, rows, mappingFor(headers), settings.countryCode)
          all = all.concat(r.rows)
          noPhone += r.noPhone
        }
        const listName = name.trim() || 'Imported list'
        const res = await importRows(listName, files.map((f) => f.file.name).join(', '), all)
        out.push({ name: listName, ...res, noPhone })
      } else {
        for (const f of files) {
          setBusy(`Importing ${f.file.name}…`)
          const { headers, rows } = split(f)
          const r = mapRows(headers, rows, mappingFor(headers), settings.countryCode)
          const listName = files.length === 1 && name.trim() ? name.trim() : baseName(f.file.name)
          const res = await importRows(listName, f.file.name, r.rows)
          out.push({ name: listName, ...res, noPhone: r.noPhone })
        }
      }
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
                <li>{r.added.toLocaleString('en-GB')} new contacts</li>
                {r.merged > 0 && <li>{r.merged.toLocaleString('en-GB')} already in another list (linked, not duplicated)</li>}
                {r.dupesInFile > 0 && <li>{r.dupesInFile.toLocaleString('en-GB')} duplicate rows in the file merged</li>}
                {r.noPhone > 0 && <li>{r.noPhone.toLocaleString('en-GB')} rows skipped: no usable phone number</li>}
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
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-4 py-8 text-center hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50">
            <FileSpreadsheet size={28} className="text-slate-400" aria-hidden />
            <span className="font-medium">{files.length ? `${files.length} file${files.length > 1 ? 's' : ''} selected` : 'Choose CSV or Excel files'}</span>
            <span className="text-sm text-slate-500">You can pick several at once, e.g. all clinic regions.</span>
            <input type="file" multiple accept=".csv,.xlsx,.txt,text/csv" className="sr-only" onChange={(e) => onPick(e.target.files)} />
          </label>
          {busy && <p className="mt-3 text-sm text-slate-500">{busy}</p>}
          {error && <p className="mt-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
        </Card>

        {files.length > 0 && first && (
          <>
            {files[0].sheets.length > 1 && (
              <FormField label="Sheet">
                <select
                  value={files[0].sheet}
                  onChange={(e) => {
                    const next = [...files]
                    next[0] = { ...next[0], sheet: Number(e.target.value) }
                    setFiles(next)
                    setMapping(guessMapping(split(next[0]).headers))
                  }}
                  className={inputCls}
                >
                  {files[0].sheets.map((s, i) => (
                    <option key={s.sheet} value={i}>
                      {s.sheet} ({Math.max(0, s.data.length - 1).toLocaleString('en-GB')} rows)
                    </option>
                  ))}
                </select>
              </FormField>
            )}

            <section>
              <h2 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Columns</h2>
              <p className="mb-2 px-1 text-sm text-slate-500">
                Matched automatically. Check the phone and company columns. {files.length > 1 && 'Other files use the same choices for columns with the same title.'}
              </p>
              <Card className="divide-y divide-slate-100 dark:divide-slate-800">
                {first.headers.map((h, i) => {
                  const sample = first.rows
                    .slice(0, 3)
                    .map((r) => String(r[i] ?? ''))
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{h || `Column ${i + 1}`}</div>
                        <div className="truncate text-xs text-slate-500">{sample || 'empty'}</div>
                      </div>
                      <select
                        value={mapping[i]}
                        aria-label={`Use column ${h} as`}
                        onChange={(e) => {
                          const m = [...mapping]
                          m[i] = e.target.value as Field
                          setMapping(m)
                        }}
                        className={cx(inputCls, 'w-40! shrink-0 py-1.5 text-sm', mapping[i] === 'skip' && 'text-slate-400')}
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
              </Card>
            </section>

            {files.length > 1 && (
              <fieldset className="space-y-2">
                <legend className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Lists</legend>
                {(
                  [
                    ['one', 'One list for all files'],
                    ['each', 'One list per file'],
                  ] as const
                ).map(([v, label]) => (
                  <label key={v} className="flex items-center gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
                    <input type="radio" name="mode" checked={mode === v} onChange={() => setMode(v)} className="h-4 w-4 accent-emerald-600" />
                    {label}
                  </label>
                ))}
              </fieldset>
            )}

            {(mode === 'one' || files.length === 1) && (
              <FormField label="List name">
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dental clinics" className={inputCls} />
              </FormField>
            )}

            {!phoneMapped && <p className="text-sm text-red-700 dark:text-red-400">Pick which column holds the phone number.</p>}
            <Button size="lg" className="w-full" disabled={!phoneMapped || !!busy || (mode === 'one' && files.length > 1 && !name.trim())} onClick={run}>
              Import
            </Button>
          </>
        )}
      </div>
    </>
  )
}
