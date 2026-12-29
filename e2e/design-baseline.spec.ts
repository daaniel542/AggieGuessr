import { expect, test } from '@playwright/test'

// BUILD_PROFILE=fixture npm run test:e2e -- design-baseline
test.skip(process.env.BUILD_PROFILE !== 'fixture', 'Requires the fixture build')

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
    for (let round = 1; round <= 5; round += 1) {
      await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing')
      await expect(page.locator('.timer-pill__round')).toHaveText(`Round ${round} of 5`)
      await page.locator('.campus-map__canvas').click()
      await button('Submit guess').click()
      if (round === 1) {
        await capture('reveal', 'Next round')
      }
      await button(round === 5 ? 'See results' : 'Next round').click()
    }
    await expect(button('Play again')).toHaveCount(0)
    await expect(page.getByText(/Sample data/)).toHaveCount(0)
    await expect(page.locator('.distribution--unavailable')).toBeVisible()
    await expect(
      page.getByText(/Today’s scores are temporarily unavailable\.|No completed games yet\. Check back soon\./),
    ).toBeVisible()
    await expect(page.locator('.distribution-plot polyline')).toHaveCount(0)
    await expect(page.locator('.distribution-plot rect')).toHaveCount(0)
    await expect(page.locator('.results-gallery button')).toHaveCount(5)
    await page.screenshot({ path: info.outputPath('results.png'), fullPage: true })
    if (width > 760) await expect(button('Share results')).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.locator('.results-gallery button').first().click()
    const table = page.getByRole('table', { name: 'Round results' })
    expect(await table.evaluate(el => el.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(1)
    await expect(page.getByRole('button', { name: 'Photo information' })).toBeVisible()
    await expect(page.getByText('Credits & attributions', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('recap.png'), fullPage: true })
    await button('Back to results').click()
    await expect(page.locator('.results-gallery button')).toHaveCount(5)
    await page.reload()
    await expect(page.locator('.home-screen')).toBeVisible()
    await expect(button('View results')).toBeVisible()
    await expect(button('Start game')).toHaveCount(0)
    await button('View results').click()
    await expect(page.locator('.results-gallery button')).toHaveCount(5)
    await expect(page.locator('.distribution--unavailable')).toBeVisible()
    await expect(button('Play again')).toHaveCount(0)
  })
}
