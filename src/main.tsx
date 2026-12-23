import '@fontsource-variable/anek-latin/standard.css'
import './style.css'
import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startOffline } from './lib/offline'
import { isTrialCopy } from './lib/saveFile'
import { memoryShelf, openVault, Vault } from './lib/store'
import './lib/phone'
import { CantOpen } from './ui/Gate'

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

const root = createRoot(document.getElementById('root')!)
try {
  // Only the trial copy may run without real storage. Its host page can refuse it.
  const vault = await openVault().catch((e) => {
    if (!isTrialCopy) throw e
    return new Vault(memoryShelf())
  })
  root.render(
    <Safety>
      <App vault={vault} />
    </Safety>,
  )
} catch {
  root.render(<CantOpen />)
}
void startOffline()
