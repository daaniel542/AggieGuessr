import { expect, test } from '@playwright/test'

// BUILD_PROFILE=fixture npm run test:e2e -- design-baseline
test.skip(process.env.BUILD_PROFILE !== 'fixture', 'Requires the one-round fixture')

for (const [width, height] of [[1440, 900], [1024, 600], [390, 844]]) {
  test(`Home and Recap at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    async function capture(screen: string, action: string) {
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.screenshot({ path: info.outputPath(screen + '.png'), animations: 'disabled' })
      await expect.soft(button(action)).toBeInViewport({ ratio: 1 })
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await capture('home', 'Start game')
    await button('Start game').click()
    await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing')
    await page.locator('.campus-map__canvas').click()
    await button('Submit guess').click()
    await button('See results').click()
    await expect(button('Play again')).toBeVisible()
    await capture('recap', 'Play again')
    const overflow = await page.getByRole('main').evaluate(main =>
      Array.from(main.querySelectorAll('*'))
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map(el => [el.className, el.scrollWidth - el.clientWidth]),
    )
    // Record existing internal scrolling separately from page overflow.
    if (overflow.length) console.log(width, 'Recap overflow in pixels', overflow)
    await expect(page.getByText('Credits & attributions', { exact: true })).toBeVisible()
  })
}
