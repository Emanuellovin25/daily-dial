import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App'
import { ToastProvider } from './components/ui'
import { startSync } from './lib/sync'
import { db } from './db'
import { ready } from './lib/migrate'

registerSW({ immediate: true })
// Upgrade data saved by older versions before anything reads it.
ready()
startSync()
// Ask the browser not to evict our data under storage pressure.
navigator.storage?.persist?.()
;if (import.meta.env.DEV) (window as unknown as { db: typeof db }).db = db

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
)
