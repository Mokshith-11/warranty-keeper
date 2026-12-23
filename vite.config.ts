import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The same security headers as the hosted app, so `npm run preview` shows any problem they cause.
const rules = JSON.parse(readFileSync('vercel.json', 'utf8')).headers[0].headers as { key: string; value: string }[]
const headers = Object.fromEntries(rules.filter((h) => h.key !== 'Strict-Transport-Security').map((h) => [h.key, h.value]))

/** Writes files.json, the list the service worker keeps for offline use. */
const offlineList = (): Plugin => ({
  name: 'offline-list',
  generateBundle(_, bundle) {
    const built = Object.keys(bundle).filter((f) => /\.(js|mjs|css|woff2)$/.test(f) && !/vietnamese/.test(f))
    const reader = ['ocr/worker.min.js', 'ocr/core-simd-lstm.wasm.js', 'ocr/eng.traineddata']
    this.emitFile({ type: 'asset', fileName: 'files.json', source: JSON.stringify([...built, ...reader], null, 1) })
  },
})

export default defineConfig({
  // Relative paths, so the build works from any folder or host.
  base: './',
  plugins: [react(), offlineList()],
  preview: { headers },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
})
