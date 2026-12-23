import { begin, test } from './helpers'
test('begin', async ({ page }, info) => {
  let loads = 0
  page.on('framenavigated', () => loads++)
  try {
    await begin(page)
    if (loads > 1) console.log(`PROBE loads=${loads} but passed`)
  } catch (e) {
    console.log(`PROBE failed loads=${loads} text=${JSON.stringify((await page.locator('body').innerText()).slice(0, 200))}`)
    throw e
  }
})
