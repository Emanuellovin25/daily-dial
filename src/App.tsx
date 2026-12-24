import { useEffect, useState } from 'react'
import { BarChart3, Home, Kanban, List, Settings as Cog, Users } from 'lucide-react'
import { cx, go } from './components/ui'
import { savedSession } from './lib/session'
import Today from './screens/Today'
import Session from './screens/Session'
import Contacts from './screens/Contacts'
import ContactDetail from './screens/ContactDetail'
import Pipeline from './screens/Pipeline'
import Lists from './screens/Lists'
import Import from './screens/Import'
import Stats from './screens/Stats'
import Settings from './screens/Settings'

function useRoute() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const f = () => {
      setHash(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return hash.replace(/^#\/?/, '').split('/')
}

const TABS = [
  { path: '', label: 'Today', icon: Home },
  { path: 'pipeline', label: 'Pipeline', icon: Kanban },
  { path: 'contacts', label: 'Contacts', icon: Users },
  { path: 'lists', label: 'Lists', icon: List },
  { path: 'stats', label: 'Stats', icon: BarChart3 },
  { path: 'settings', label: 'Settings', icon: Cog },
]

export default function App() {
  const [page, arg] = useRoute()

  // The phone may have closed the app during a call: open it again on that call, to pick the result.
  useEffect(() => {
    const d = savedSession()?.dialed
    if (d && page !== 'session') go('session')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (page === 'session') return <Session key={arg} startId={arg} />

  let screen
  switch (page) {
    case 'contacts':
      screen = <Contacts key={arg} show={arg} />
      break
    case 'contact':
      screen = <ContactDetail id={arg} />
      break
    case 'pipeline':
      screen = <Pipeline />
      break
    case 'lists':
      screen = <Lists />
      break
    case 'import':
      screen = <Import />
      break
    case 'stats':
      screen = <Stats />
      break
    case 'settings':
      screen = <Settings />
      break
    default:
      screen = <Today />
  }
  const active = page === 'contact' ? 'contacts' : page === 'import' ? 'lists' : page || ''

  return (
    <div className="mx-auto min-h-dvh max-w-lg pb-24">
      <main>{screen}</main>
      <nav aria-label="Main" className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-lg">
          {TABS.map(({ path, label, icon: Icon }) => (
            <a
              key={label}
              href={`#/${path}`}
              aria-current={active === path ? 'page' : undefined}
              className={cx(
                'flex flex-1 flex-col items-center gap-0.5 pb-1 pt-2 text-[11px] font-medium',
                active === path ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400',
              )}
            >
              <Icon size={22} aria-hidden />
              {label}
            </a>
          ))}
        </div>
      </nav>
    </div>
  )
}
