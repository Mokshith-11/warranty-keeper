import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// The same security headers as the hosted app, so `npm run preview` shows any problem they cause.
const rules = JSON.parse(readFileSync('vercel.json', 'utf8')).headers[0].headers as { key: string; value: string }[]
const headers = Object.fromEntries(rules.filter((h) => h.key !== 'Strict-Transport-Security').map((h) => [h.key, h.value]))
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

/** Writes dist/sw.js with the exact files of this build, so each version is kept whole. */
const offlineCopy = (): Plugin => ({
  name: 'offline-copy',
  apply: 'build',
  writeBundle({ dir }) {
    const files = readdirSync(dir!, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name).slice(dir!.length + 1).replaceAll('\\', '/'))
      .filter((f) => !/vietnamese|^sw\.js$|^licenses\.txt$/.test(f))
      .sort()
    const reader = files.filter((f) => /^ocr\/|^assets\/pdf/.test(f))
    const shell = files.filter((f) => !reader.includes(f) && f !== 'index.html')
    const hash = (list: string[]) => {
      const h = createHash('sha256')
      for (const f of list) h.update(f).update(readFileSync(join(dir!, f)))
      return h.digest('hex').slice(0, 12)
    }
    const code = readFileSync('src/sw.js', 'utf8')
      .replace('__VERSION__', hash([...shell, 'index.html']))
      .replace('__SHELL__', JSON.stringify(['./', ...shell.map((f) => `./${f}`)]))
      .replace('__READER__', JSON.stringify(reader.map((f) => `./${f}`)))
      .replace('__READER_VERSION__', hash(reader))
    writeFileSync(join(dir!, 'sw.js'), code)
  },
})

export default defineConfig({
  // Relative paths, so the build works from any folder or host.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react(), offlineCopy()],
  preview: { headers },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { include: ['test/*.test.{ts,tsx}'] }, // test/e2e runs in real browsers, with Playwright
})
