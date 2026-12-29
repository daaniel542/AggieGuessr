import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

test.skip(process.env.BUILD_PROFILE !== 'fixture', 'Uses the local fixture photo')

// Supply five distinct camera positions only in this test's isolated dev server.
test('review five completed rounds, recover a failed map and replay', async ({ page }) => {
  const catalog = JSON.parse(readFileSync('content/catalog.fixture.json', 'utf8'))
  const original = catalog.rounds[0]
  catalog.rounds = Array.from({ length: 5 }, (_, index) => ({
    ...original,
    id: 'test-' + index,
    label: 'Test location ' + index,
    camera: { ...original.camera, lat: original.camera.lat + index * .001 },
    revealNote: 'Test story ' + index,
  }))
  // Exercise the real walk fallback without requiring public panorama files.
  const route = catalog.rounds[4]
  const nodes = [0, 1, 2].map(index => {
    const id = 'sphere-' + index
    catalog.assets[id] = {
      ...catalog.assets[original.assetId], id, kind: 'sphere', width: 2048, height: 1024,
      url: '/media/fixture/' + id + '.jpg',
    }
    return {
      id, sphereAssetId: id,
      camera: { ...route.camera, lng: route.camera.lng + (index - 1) * .0001 },
      links: [0, 1, 2].filter(i => Math.abs(i - index) === 1).map(i => ({
        targetNodeId: 'sphere-' + i, label: 'Step', yaw: 0, pitch: 0, arrivalYaw: 0,
      })),
    }
  })
  catalog.rounds[4] = {
    kind: 'walk', id: route.id, label: route.label, startNodeId: nodes[1].id,
    fallbackAssetId: original.assetId, initialYaw: 0, initialPitch: 0, nodes,
  }
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.includes('webgl') ? null : getContext.call(this, type, ...args)
    }
  })
  const server = await createServer({
    mode: 'fixture',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [{
      name: 'five-test-rounds',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/catalog.fixture.json?raw')) {
          return 'export default ' + JSON.stringify(JSON.stringify(catalog))
        }
      },
    }],
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Start game').click()
    for (let i = 0; i < 5; i++) {
      await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing')
      await page.locator('.campus-map__canvas').click()
      await button('Submit guess').click()
      if (i === 4) await page.route('**/*.geojson', route => route.abort())
      if (i < 4) await button('Next round').click()
      else await expect(button('See results')).toBeVisible()
    }
    const thumbnail = page.locator('.results-gallery button').nth(2)
    await expect(thumbnail).toBeVisible({ timeout: 8000 })
    await thumbnail.click()
    const rows = page.locator('.recap-table tbody tr')
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(2)).toHaveAttribute('data-selected', 'true')
    await expect(rows.filter({ hasText: '360° walk' })).toHaveCount(1)
    await expect(button('Retry map')).toBeVisible()
    await rows.nth(1).getByRole('button').press('Enter')
    await page.unroute('**/*.geojson')
    await button('Retry map').click()
    for (const index of [1, 3, 0]) {
      const row = rows.nth(index)
      const select = row.getByRole('button')
      await select.press('Enter')
      await expect(select).toBeFocused()
      await expect(select).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.recap-story > div h2')).toHaveText(await select.innerText())
      await expect(page.locator('.campus-map__distance')).toHaveText(await row.locator('td').nth(1).innerText())
      await expect(page.locator('.campus-map__marker--start')).toHaveCount(1)
    }
    await button('Back to results').click()
    await expect(thumbnail).toBeFocused()
    await button('Play again').click()
    await expect(page.locator('.timer-pill__round')).toHaveText('Round 1 of 5')
    await expect(page.locator('.campus-map__marker--start')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
