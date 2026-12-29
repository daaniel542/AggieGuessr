import { expect, test } from '@playwright/test'

test.skip(process.env.BUILD_PROFILE !== 'fixture', 'Requires the fixture build')

for (const [width, height] of [[1440,900], [1024,600], [390,844]]) {
  test(`map and submit stay aligned at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({width, height})
    await page.goto('/')
    await page.getByRole('button', {name:'Start game'}).click()
    const map = page.locator('.map-dock')
    const submit = page.locator('.game-hud__submit-btn')
    await expect(map).toBeVisible()
    for (const pinned of [false, true]) {
      if (pinned) {
        await page.locator('.campus-map__canvas').click()
        await page.getByRole('button', {name: 'Expand map'}).click()
        await expect(map).toHaveAttribute('data-expanded', 'true')
        await page.getByRole('button', {name: 'Collapse map'}).click()
        await expect(map).toHaveAttribute('data-expanded', 'false')
      }
      await expect(submit).toBeEnabled({enabled: pinned})
      const frame = (await map.boundingBox())!
      const action = (await submit.boundingBox())!
      expect(frame.x).toBeCloseTo(action.x, 0)
      expect(frame.width).toBeCloseTo(action.width, 0)
      expect(frame.y).toBeGreaterThanOrEqual(0)
      expect(action.y + action.height).toBeLessThanOrEqual(height)
      const gap = action.y - (frame.y + frame.height)
      expect(gap).toBeCloseTo(8, 0)
      if (width === 1440) expect(frame.width).toBeGreaterThan(344)
    }
  })
}
