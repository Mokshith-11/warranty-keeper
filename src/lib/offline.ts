import { isTrialCopy } from './saveFile'

/** Talks to the service worker (src/sw.js): the offline copy, and moving to a new version. */

/** A new version, downloaded and waiting. */
let waiting: ServiceWorker | null = null
/** Another window already moved to the new version, so this one only has to reload. */
let movedOn = false
let pressed = false
let readerKept = false
const watchers = new Set<() => void>()
const changed = () => watchers.forEach((w) => w())

export const offline = {
  watch: (w: () => void) => (watchers.add(w), () => void watchers.delete(w)),
  updateReady: () => !!waiting || movedOn,
  /** True once photo and PDF reading also work without a network. */
  readerKept: () => readerKept,
  /** Reloads into the new version. */
  update: () => {
    if (movedOn) return location.reload()
    pressed = true
    waiting?.postMessage('update')
  },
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
  let hadOne = !!sw.controller
  // Reload only when Update was pressed here. The very first worker also takes over the page, and a
  // reload then would wipe a passcode that is being typed.
  sw.addEventListener('controllerchange', () => {
    if (pressed) return location.reload()
    if (hadOne) {
      movedOn = true
      changed()
    }
    hadOne = true
  })
  sw.addEventListener('message', (e) => {
    if (e.data === 'reader kept') {
      readerKept = true
      changed()
    }
  })
  try {
    const registration = await sw.register('./sw.js', { updateViaCache: 'none' })
    const found = (worker: ServiceWorker | null) => {
      if (!worker || !sw.controller) return // the first version is no update
      waiting = worker
      changed()
    }
    found(registration.waiting)
    const follow = () => {
      const worker = registration.installing
      worker?.addEventListener('statechange', () => worker.state === 'installed' && found(worker))
    }
    follow()
    registration.addEventListener('updatefound', follow)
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
