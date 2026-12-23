import { defineConfig, devices } from '@playwright/test'

// The built app, with the hosted app's security headers, in two real browser engines.
// `npm run build` first, then `npm run e2e`.
export default defineConfig({
  testDir: 'test/e2e',
  outputDir: 'test-results/runs',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173/', trace: 'retain-on-failure', locale: 'en-IN', timezoneId: 'Asia/Kolkata' },
  projects: [
    { name: 'android', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
  ],
  // More than one server on purpose, so Vite's one-at-a-time lock is off. Tests change the last two
  // folders while the app is open, to try an update and the move from the first public version.
  webServer: [
    { command: 'npx vite preview --port 4173 --strictPort --bypass-lock', url: 'http://localhost:4173/' },
    {
      command: 'node test/e2e/copy-build.mjs && npx vite preview --outDir dist-next --port 4174 --strictPort --bypass-lock',
      url: 'http://localhost:4174/',
    },
    {
      command: 'node test/e2e/copy-build.mjs && npx vite preview --outDir dist-upgrade --port 4175 --strictPort --bypass-lock',
      url: 'http://localhost:4175/',
    },
  ],
})
