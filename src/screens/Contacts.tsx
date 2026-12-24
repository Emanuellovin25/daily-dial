import { useDeferredValue, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Search } from 'lucide-react'
import { db } from '../db'
import { norm } from '../lib/importer'
import { STAGE_LABEL, type Stage } from '../types'
import { Card, Empty, PageHeader, cx, inputCls, useNow } from '../components/ui'
import { ContactRow } from '../components/contact'

const FILTERS: (Stage | 'all' | 'followup')[] = ['all', 'followup', 'interested', 'test', 'loom', 'demo', 'proposal', 'talked', 'attempted', 'new', 'paused', 'won', 'lost', 'dnc', 'invalid']

/** `show`: the stage to start with, when another screen links here. */
export default function Contacts({ show }: { show?: string }) {
  const now = useNow(60_000)
  const [q, setQ] = useState('')
  const [stage, setStage] = useState<(typeof FILTERS)[number]>(FILTERS.find((f) => f === show) ?? 'all')
  const [list, setList] = useState('')
  const [limit, setLimit] = useState(50)
  const query = useDeferredValue(q)

  const contacts = useLiveQuery(() => db.contacts.filter((c) => !c.deleted).toArray(), [])
  const lists = useLiveQuery(() => db.lists.toArray().then((l) => l.filter((x) => !x.deleted)), [])

  const filtered = useMemo(() => {
    if (!contacts) return []
    const n = norm(query)
    const digits = query.replace(/\D/g, '')
    let out = contacts.filter((c) => {
      if (list && !c.listIds.includes(list)) return false
      if (stage === 'followup') return !!c.followUpAt
      if (stage !== 'all' && c.stage !== stage) return false
      if (!n) return true
      if (digits.length >= 3 && c.phone.includes(digits)) return true
      return norm(`${c.company} ${c.person ?? ''} ${c.area ?? ''}`).includes(n)
    })
    if (stage === 'followup') out = out.sort((a, b) => a.followUpAt!.localeCompare(b.followUpAt!))
    else if (stage === 'all' && !n) out = out.sort((a, b) => (b.lastCallAt ?? '').localeCompare(a.lastCallAt ?? '') || a.rank - b.rank)
    return out
  }, [contacts, query, stage, list])

  return (
    <>
      <PageHeader title="Contacts" subtitle={contacts ? `${filtered.length.toLocaleString('en-GB')} shown` : undefined} />
      <div className="space-y-3 px-4 pb-6">
        <div className="relative">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setLimit(50)
            }}
            placeholder="Search name, area or phone"
            aria-label="Search contacts"
            className={cx(inputCls, 'pl-10')}
          />
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => {
                setStage(f)
                setLimit(50)
              }}
              aria-pressed={stage === f}
              className={cx(
                'shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ring-1',
                stage === f
                  ? 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900'
                  : 'bg-white ring-slate-300 dark:bg-slate-900 dark:ring-slate-700',
              )}
            >
              {f === 'all' ? 'All' : f === 'followup' ? 'Has follow-up' : STAGE_LABEL[f]}
            </button>
          ))}
        </div>
        {lists && lists.length > 1 && (
          <select value={list} onChange={(e) => setList(e.target.value)} aria-label="Filter by list" className={inputCls}>
            <option value="">All lists</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        <Card className="divide-y divide-slate-100 dark:divide-slate-800">
          {!contacts && <div className="p-6 text-center text-sm text-slate-500">Loading…</div>}
          {contacts && !filtered.length && <Empty title="No contacts match" />}
          {filtered.slice(0, limit).map((c) => (
            <ContactRow key={c.id} c={c} now={now} kind={c.followUpAt ? 'followup' : undefined} />
          ))}
          {filtered.length > limit && (
            <button onClick={() => setLimit(limit + 100)} className="w-full px-4 py-3 text-left text-sm font-medium text-slate-600 dark:text-slate-400">
              Show more ({(filtered.length - limit).toLocaleString('en-GB')} left)
            </button>
          )}
        </Card>
      </div>
    </>
  )
}
