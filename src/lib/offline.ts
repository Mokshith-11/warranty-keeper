import { isTrialCopy } from './saveFile'

/** Talks to the service worker (src/sw.js): the offline copy, and moving to a new version. */

let waiting: ServiceWorker | null = null
let readerKept = false
const watchers = new Set<() => void>()
const changed = () => watchers.forEach((w) => w())

export const offline = {
  watch: (w: () => void) => (watchers.add(w), () => void watchers.delete(w)),
  updateReady: () => !!waiting,
  /** True once photo and PDF reading also work without a network. */
  readerKept: () => readerKept,
  /** Reloads into the new version. */
  update: () => waiting?.postMessage('update'),
  /** Fetches the 11 MB photo and PDF reader for offline use. Waits when the phone saves data. */
  keepReader: () => {
    const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
    if (!isTrialCopy && !saving) void navigator.serviceWorker?.ready.then((r) => r.active?.postMessage('keep reader')).catch(() => {})
  },
}

/** Needs https or localhost, and the trial copy inside Claude can't have one. */
export async function startOffline() {
  if (!import.meta.env.PROD || isTrialCopy || !('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  const hadOne = !!sw.controller
  let reloading = false
  sw.addEventListener('controllerchange', () => {
    // The first worker taking over is no update.
    if (!hadOne && !waiting) return
    if (!reloading) location.reload()
    reloading = true
  })
  sw.addEventListener('message', (e) => {
    if (e.data === 'reader kept') {
      readerKept = true
      changed()
    }
  })
  try {
    const registration = await sw.register('./sw.js', { updateViaCache: 'none' })
    const look = () => {
      if (registration.waiting && sw.controller) {
        waiting = registration.waiting
        changed()
      }
    }
    look()
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', look)
    })
    let checked = Date.now()
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || Date.now() - checked < 3_600_000) return
      checked = Date.now()
      void registration.update().catch(() => {})
    })
  } catch {
    /* the app still works, only not offline */
  }
}
