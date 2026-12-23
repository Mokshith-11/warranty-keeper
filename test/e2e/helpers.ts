import { expect, test as base, type Page } from '@playwright/test'

export const PASS = 'mango tiger ladder'
export const BILLS = 'test/bills'

/** Every test also fails if the page logs an error, breaks a security rule or calls another site. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page, baseURL }, use, info) => {
    const trouble: string[] = []
    page.on('pageerror', (e) => trouble.push(`error: ${e.message}`))
    // The reading engine prints its guess at the picture's sharpness as an error. It isn't one.
    page.on('console', (m) => m.type() === 'error' && !/^Estimating resolution as/.test(m.text()) && trouble.push(`console: ${m.text()}`))
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (/^https?:$/.test(url.protocol) && url.origin !== new URL(baseURL!).origin && !['4174', '4175'].includes(url.port)) trouble.push(`outside: ${r.url()}`)
    })
    await use(page)
    // Taking a picture of the page adds a style of the test's own, and Safari's engine reports that.
    const pictures = info.file.endsWith('looks.spec.ts') ? /^console: Refused to apply a stylesheet/ : null
    // Going offline on purpose, or reloading in the middle of reading a photo, makes the browser say so.
    const expected = /ERR_INTERNET_DISCONNECTED|due to access control checks|Load failed|offline|File could not be read/i
    expect(trouble.filter((t) => !expected.test(t) && !pictures?.test(t))).toEqual([])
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
