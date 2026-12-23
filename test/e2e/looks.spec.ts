import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { addSamples, begin, expect, test } from './helpers'

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every screen is readable and reachable, ${colorScheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const problems: string[] = []
    const look = async (name: string, on: Page = page) => {
      await on.screenshot({ path: `test-results/screens/${info.project.name}-${colorScheme}-${name}.png`, fullPage: true })
      const { violations } = await new AxeBuilder({ page: on }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      for (const v of violations) problems.push(...v.nodes.map((n) => `${name}: ${v.id}: ${n.target} ${n.failureSummary}`))
      // Nothing may run off the side of a small phone.
      const size = on.viewportSize()!
      await on.setViewportSize({ width: 320, height: size.height })
      const wide = await on.evaluate(() =>
        document.documentElement.scrollWidth > innerWidth
          ? [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}#${e.id}.${e.className}`)
          : [],
      )
      if (wide.length) problems.push(`${name}: wider than a 320 px screen: ${wide.join(' ')}`)
      const cut = await on.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('button, label, h1, h2, p, a')]
          .filter((e) => e.offsetParent && !e.querySelector('input[type=file]') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 4) && getComputedStyle(e).display !== 'inline')
          .map((e) => e.innerText.slice(0, 40)),
      )
      problems.push(...cut.map((t) => `${name}: text cut off or spilling over at 320 px: ${t}`))
      await on.setViewportSize(size)
    }
    await page.goto('./')
    await expect(page.getByRole('heading', { name: 'Protect your bills' })).toBeVisible()
    await look('1-new')
    await begin(page)
    await look('2-empty')
    await addSamples(page)
    await look('3-home')
    await page.getByRole('button', { name: 'Add a bill' }).click()
    await look('4-add')
    await page.getByRole('button', { name: /type the details/ }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await look('5-form')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.locator('.slip').first().click()
    await expect(page.getByAltText('The saved bill', { exact: true })).toBeVisible()
    await look('6-item')
    await page.getByRole('button', { name: 'Draft a claim' }).click()
    await look('7-claim')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Security' }).click()
    for (const part of await page.locator('summary').all()) await part.click()
    await look('8-security')
    await page.getByRole('button', { name: 'Lock now' }).click()
    await look('9-locked')
    expect(problems).toEqual([])
  })
}
