/** What kind of browser the app runs in, and the "install" button that some browsers offer. */

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let offer: InstallPrompt | null = null
const watchers = new Set<() => void>()
const changed = () => watchers.forEach((w) => w())

addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  offer = e as InstallPrompt
  changed()
})
addEventListener('appinstalled', () => {
  offer = null
  changed()
})

export const install = {
  /** For useSyncExternalStore. */
  watch: (w: () => void) => (watchers.add(w), () => void watchers.delete(w)),
  ready: () => !!offer,
  ask: async () => {
    const mine = offer
    offer = null
    await mine?.prompt()
    changed()
  },
}

export const isInstalled = () =>
  !!globalThis.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

/** iPhone and iPad. A new iPad says it is a Mac, but a Mac has no touch screen. */
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** A page opened inside another app, such as Instagram. Its storage is separate and easily wiped. */
export const isInsideApp = () => /; wv\)|Instagram|FBAN|FBAV|Line\//.test(navigator.userAgent)
