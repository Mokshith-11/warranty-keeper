// Keeps the app working with no network. Bills are not here: they live in the app's own database.
// vite.config.ts fills in the three lists below and writes this file to dist/sw.js.
//
// Every version is kept whole in its own cache. An open page never gets half of one version and
// half of another, and a new version waits until the person presses Update or closes the app.
const VERSION = '__VERSION__'
const SHELL = __SHELL__
const READER = __READER__ // the photo and PDF reader: large, and rarely changed

const SHELL_CACHE = `warranty-keeper-shell-${VERSION}`
const READER_CACHE = `warranty-keeper-reader-__READER_VERSION__`

self.addEventListener('install', (event) => {
  // "reload" skips the browser's own cache, which may still hold the last version.
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL.map((f) => new Request(f, { cache: 'reload' })))))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((n) => n.startsWith('warranty-keeper-') && n !== SHELL_CACHE && n !== READER_CACHE).map((n) => caches.delete(n))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'update') self.skipWaiting()
  if (event.data === 'keep reader') event.waitUntil(keepReader(event.source))
})

async function keepReader(page) {
  const cache = await caches.open(READER_CACHE)
  for (const file of READER) if (!(await cache.match(file))) await cache.add(file)
  page?.postMessage('reader kept')
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  const home = new URL('./', location.href)
  const wanted = request.mode === 'navigate' && url.pathname === home.pathname ? './' : request
  event.respondWith(find(wanted).then((hit) => hit ?? fetch(request)))
})

const find = async (wanted) =>
  (await (await caches.open(SHELL_CACHE)).match(wanted, { ignoreVary: true })) ??
  (await (await caches.open(READER_CACHE)).match(wanted, { ignoreVary: true }))
