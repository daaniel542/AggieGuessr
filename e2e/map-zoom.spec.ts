import { expect, test } from '@playwright/test'

test('map labels follow rapid zoom steps without fetching new tiles or placing pins', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Start game' }).click()
  await page.getByRole('button', { name: 'Place guess' }).click()
  await expect(page.locator('.campus-map__label').first()).toBeVisible()
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  const changes = await page.locator('.campus-map').evaluate(async map => {
    const labels = map.querySelector('.campus-map__labels')!
    const moved = []
    for (const direction of ['in', 'in', 'out', 'out']) {
      const before = labels.innerHTML
      map.querySelector<HTMLElement>('.leaflet-control-zoom-' + direction)!.click()
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      moved.push(labels.innerHTML !== before)
    }
    return moved
  })
  expect(changes).toEqual([true, true, true, true])
  const labels = page.locator('.campus-map__labels')
  const beforeWheel = await labels.innerHTML()
  await page.locator('.campus-map__canvas').hover()
  await page.mouse.wheel(0, -120)
  await expect.poll(() => labels.innerHTML()).not.toBe(beforeWheel)
  await expect(page.locator('.campus-map__label--road-major').first()).toBeVisible()
  await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)
  expect(requests.filter(url => url.includes('/map/'))).toEqual([])
})

test('a road stays labeled when its longest segment is outside the view', async ({ page }) => {
  const road = (west: number, east: number) => ({
    type: 'Feature',
    properties: { layer: 'road', kind: 'major', name: 'Campus Way', tier: 1 },
    geometry: { type: 'LineString', coordinates: [[west, 38.537], [east, 38.537]] },
  })
  await page.route('**/uc-davis.geojson', route => route.fulfill({
    json: {
      type: 'FeatureCollection',
      features: [road(-121.772, -121.764), road(-121.755, -121.751)],
    },
  }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Start game' }).click()
  await page.getByRole('button', { name: 'Place guess' }).click()
  const label = page.getByText('Campus Way', { exact: true })
  await expect(label).toBeVisible()
  for (let i = 0; i < 6; i++) await page.locator('.leaflet-control-zoom-in').click()
  await expect(label).toBeVisible()
  await expect(label).toHaveCount(1)
})
