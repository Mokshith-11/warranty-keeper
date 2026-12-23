import '@fontsource-variable/anek-latin/standard.css'
import './style.css'
import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { openVault } from './lib/store'
import { isTrialCopy } from './lib/saveFile'

/** If a screen breaks, say what to do instead of showing a blank page. */
class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className="home">
        <section className="empty slip" role="alert">
          <h2>This screen stopped working</h2>
          <p>Your saved bills are still on this phone. Open the app again to carry on.</p>
          <button type="button" className="button" onClick={() => location.reload()}>
            Open again
          </button>
        </section>
      </main>
    )
  }
}

// The first version kept the person's name here, readable. It now lives in the vault.
try {
  localStorage.removeItem('warranty-keeper-name')
} catch {
  /* storage is off, so there is nothing to remove */
}

const vault = await openVault()
createRoot(document.getElementById('root')!).render(
  <Safety>
    <App vault={vault} />
  </Safety>,
)

// Offline copy. It needs https or localhost, and the trial copy inside Claude can't have one.
if (import.meta.env.PROD && !isTrialCopy && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('./sw.js')
    .then(async () => {
      const ready = await navigator.serviceWorker.ready
      const keep: string[] = await (await fetch('./files.json')).json()
      ready.active?.postMessage({ keep: keep.map((f) => new URL(f, document.baseURI).href) })
    })
    .catch(() => {})
}
