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
    await expect(map).toHaveAttribute('data-split', 'true')
    const photo = page.locator('.scene-layer')
    await expect(photo).not.toHaveAttribute('inert', '')
    const picture = (await photo.boundingBox())!
    const inset = (await map.boundingBox())!
    if (width > 760) {
      expect(inset.x).toBeGreaterThanOrEqual(picture.x + picture.width)
      expect(inset.width).toBeLessThan(width / 2)
      expect(inset.height).toBeLessThan(inset.width)
      const submit = (await button('Tap the map to place a pin').boundingBox())!
      expect(submit.y - (inset.y + inset.height)).toBeCloseTo(8, 0)
    } else {
      expect(inset.y).toBeGreaterThanOrEqual(picture.y + picture.height)
    }
    await expect(button('Tap the map to place a pin')).toBeDisabled()
    await page.locator('.campus-map__canvas').click()
    await expect(button('Submit guess')).toBeEnabled()
    await button('Hide map').click()
    await expect(map).toBeHidden()
    const timer = page.locator('.timer-pill__time')
    const before = await timer.innerText()
    await page.clock.runFor(2000)
    await expect(timer).not.toHaveText(before)
    await button('Show map').click()
    await button('Expand map').click()
    expect(await map.boundingBox()).toMatchObject({ x: 0, y: 0, width, height })
    await expect(photo).toHaveAttribute('inert', '')
    await button('Split view').click()
    await expect(map).toHaveAttribute('data-split', 'true')
    await expect(button('Submit guess')).toBeInViewport({ ratio: 1 })
    await expect(button('Submit guess')).toBeEnabled()
    await button('Submit guess').click()
    await expect(page.getByRole('region', { name: 'Round result' })).toBeVisible()
  })
}
