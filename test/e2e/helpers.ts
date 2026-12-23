import { expect, test as base, type Page } from '@playwright/test'

export const PASS = 'mango tiger ladder'
export const BILLS = 'test/bills'

/** Every test also fails if the page logs an error, breaks a security rule or calls another site. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page, baseURL }, use) => {
    const trouble: string[] = []
    page.on('pageerror', (e) => trouble.push(`error: ${e.message}`))
    page.on('console', (m) => m.type() === 'error' && trouble.push(`console: ${m.text()}`))
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (/^https?:$/.test(url.protocol) && url.origin !== new URL(baseURL!).origin && url.port !== '4174') trouble.push(`outside: ${r.url()}`)
    })
    await use(page)
    // Going offline on purpose makes the browser report failed loads.
    expect(trouble.filter((t) => !/ERR_INTERNET_DISCONNECTED|due to access control checks|Load failed|offline/i.test(t))).toEqual([])
  },
})
export { expect }

export async function begin(page: Page, address = './') {
  await page.goto(address)
  await page.getByLabel('New passcode', { exact: true }).fill(PASS)
  await page.getByLabel('Type it again', { exact: true }).fill(PASS)
  await page.getByRole('button', { name: 'Set passcode' }).click()
  await expect(page.getByRole('heading', { name: 'Keep this recovery code' })).toBeVisible()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Open my bills' }).click()
  await expect(page.getByRole('heading', { name: 'Warranty keeper' })).toBeVisible()
}
export async function unlock(page: Page) {
  await page.getByLabel('Passcode', { exact: true }).fill(PASS)
  await page.getByRole('button', { name: 'Unlock' }).click()
}
export const addSamples = async (page: Page) => {
  await page.getByRole('button', { name: /3 sample bills/ }).click()
  await expect(page.getByText('2 of 3 still covered, 1 ending soon')).toBeVisible()
}
export const readDone = (page: Page) => expect(page.getByText(/Filled \d+ detail/)).toBeVisible({ timeout: 75_000 })
