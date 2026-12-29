import { expect, test } from '@playwright/test'

test.skip(process.env.BUILD_PROFILE !== 'fixture', 'Requires the fixture build')

for (const [width, height] of [[1440, 900], [1024, 600], [390, 844]]) {
  test(`photo and map switch cleanly at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.clock.install()
    await page.goto('/')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Start game').click()
    const map = page.locator('.map-dock')
    await expect(map).toBeHidden()
    await expect(page.locator('.scene-layer')).not.toHaveAttribute('inert', '')
    await button('Place guess').click()
    await expect(map).toBeVisible()
    await expect(page.locator('.scene-layer')).toHaveAttribute('inert', '')
    expect(await map.boundingBox()).toMatchObject({ x: 0, y: 0, width, height })
    await expect(button('Tap the map to place a pin')).toBeDisabled()
    await page.locator('.campus-map__canvas').click()
    await expect(button('Submit guess')).toBeEnabled()
    await button('View photo').click()
    await expect(map).toBeHidden()
    const timer = page.locator('.timer-pill__time')
    const before = await timer.innerText()
    await page.clock.runFor(2000)
    await expect(timer).not.toHaveText(before)
    await button('View map').click()
    await expect(button('Submit guess')).toBeInViewport({ ratio: 1 })
    await expect(button('Submit guess')).toBeEnabled()
    await button('Submit guess').click()
    await expect(page.getByRole('region', { name: 'Round result' })).toBeVisible()
  })
}
