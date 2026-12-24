import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Upload } from 'lucide-react'
import { db, saveOne } from '../db'
import { activeListIds, deleteList, ensurePlan, setListKind } from '../lib/actions'
import { KINDS } from '../lib/importer'
import { CLOSED_STAGES, KIND_LABEL, type CallList, type ListKind } from '../types'
import { Button, Card, Empty, Field, PageHeader, Sheet, cx, go, inputCls, useToast } from '../components/ui'

export default function Lists() {
  const toast = useToast()
  const lists = useLiveQuery(() => db.lists.toArray().then((l) => l.filter((x) => !x.deleted)), [])
  const stats = useLiveQuery(async () => {
    const out = new Map<string, { total: number; fresh: number; open: number; closed: number }>()
    await db.contacts.each((c) => {
      if (c.deleted) return
      for (const l of c.listIds) {
        const s = out.get(l) ?? { total: 0, fresh: 0, open: 0, closed: 0 }
        s.total++
        if (c.stage === 'new') s.fresh++
        else if (CLOSED_STAGES.includes(c.stage)) s.closed++
        else s.open++
        out.set(l, s)
      }
    })
    return out
  }, [])
  const [editing, setEditing] = useState<CallList | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<CallList | null>(null)

  const toggle = async (l: CallList) => {
    await saveOne('lists', { ...l, active: !l.active })
    await ensurePlan(new Date(), { listFilter: await activeListIds() })
  }

  return (
    <>
      <PageHeader
        title="Lists"
        right={
          <Button size="sm" onClick={() => go('import')}>
            <Upload size={16} /> Import
          </Button>
        }
      />
      <div className="space-y-3 px-4 pb-6">
        {lists && !lists.length && (
          <Card>
            <Empty title="No lists yet">Import a CSV or Excel file to get started.</Empty>
          </Card>
        )}
        {lists?.map((l) => {
          const s = stats?.get(l.id) ?? { total: 0, fresh: 0, open: 0, closed: 0 }
          const worked = s.total ? Math.round(((s.total - s.fresh) / s.total) * 100) : 0
          return (
            <Card key={l.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate font-semibold">{l.name}</h2>
                  <p className="text-sm text-slate-500">
                    {KIND_LABEL[l.kind ?? 'clinic']} · {s.total.toLocaleString('en-GB')} contacts · {s.fresh.toLocaleString('en-GB')} not called yet
                  </p>
                </div>
                <label className="flex shrink-0 items-center gap-2 text-sm">
                  <span className="text-slate-500">{l.active ? 'In daily mix' : 'Paused'}</span>
                  <input type="checkbox" checked={l.active} onChange={() => toggle(l)} className="h-5 w-5 accent-emerald-600" />
                </label>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="progressbar" aria-valuenow={worked} aria-valuemin={0} aria-valuemax={100} aria-label={`${l.name} worked`}>
                <div className="h-full bg-emerald-500" style={{ width: `${worked}%` }} />
              </div>
              <div className="mt-1 flex justify-between text-xs text-slate-500">
                <span>{worked}% worked</span>
                <span>
                  {s.open} in progress · {s.closed} closed
                </span>
              </div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEditing({ ...l })}>
                  {l.script ? 'Edit script' : 'Add script'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing({ ...l })}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto text-red-700 dark:text-red-400" onClick={() => setConfirmDelete(l)}>
                  Delete
                </Button>
              </div>
            </Card>
          )
        })}
      </div>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="List">
        {editing && (
          <div className="space-y-3">
            <Field label="Name">
              <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Who is in it" hint="Decides the call script and the default value of a deal.">
              <select value={editing.kind ?? 'clinic'} onChange={(e) => setEditing({ ...editing, kind: e.target.value as ListKind })} className={inputCls}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Script for this list" hint="Shown during calls to contacts in this list. Your opener, the 2–3 questions, the ask.">
              <textarea
                value={editing.script ?? ''}
                onChange={(e) => setEditing({ ...editing, script: e.target.value })}
                rows={8}
                className={cx(inputCls, 'resize-y')}
                placeholder={'Hola, ¿hablo con el responsable de la clínica? Soy … de …\nLe llamo porque …'}
              />
            </Field>
            <Button
              className="w-full"
              onClick={async () => {
                const before = lists?.find((l) => l.id === editing.id)?.kind ?? 'clinic'
                const kind = editing.kind ?? 'clinic'
                await saveOne('lists', editing)
                if (kind !== before) await setListKind(editing.id, kind)
                setEditing(null)
              }}
            >
              Save
            </Button>
          </div>
        )}
      </Sheet>

      <Sheet open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title={`Delete "${confirmDelete?.name}"?`}>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Contacts you never called that are only in this list are erased. Contacts you already called, or that are in other lists, are kept with their history.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmDelete(null)}>
            Cancel
          </Button>
          <Button
            className="flex-1 !bg-red-600 !text-white"
            onClick={async () => {
              const l = confirmDelete!
              setConfirmDelete(null)
              await deleteList(l.id)
              await ensurePlan(new Date(), { listFilter: await activeListIds() })
              toast(`Deleted ${l.name}`)
            }}
          >
            Delete list
          </Button>
        </div>
      </Sheet>
    </>
  )
}
