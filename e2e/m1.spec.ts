import { expect, test, type Locator, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

import { createServer, type ViteDevServer } from 'vite'

// The milestone checks intentionally exercise a known, single-round answer.
// Keep their catalog isolated from the five-round gameplay tests.
test.describe.configure({ mode: 'default' })
let server: ViteDevServer
let baseOrigin: string
test.beforeAll(async () => {
  const catalog = JSON.parse(fs.readFileSync('content/catalog.fixture.json', 'utf8'))
  catalog.rounds = catalog.rounds.filter((round: { label: string }) =>
    round.label === 'Mrak Hall across Lake Spafford')
  server = await createServer({
    mode: 'fixture',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [{
      name: 'single-round-test',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/catalog.fixture.json?raw')) {
          return 'export default ' + JSON.stringify(JSON.stringify(catalog))
        }
      },
    }],
  })
  await server.listen()
  baseOrigin = new URL(server.resolvedUrls!.local[0]).origin
})
test.afterAll(async () => { await server?.close() })
const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results')

interface Rect {
  x: number
  y: number
  width: number
  height: number
  left: number
  right: number
  top: number
  bottom: number
}

function toRect(box: { x: number; y: number; width: number; height: number }): Rect {
  return {
    ...box,
    left: box.x,
    right: box.x + box.width,
    top: box.y,
    bottom: box.y + box.height,
  }
}

function rectsOverlap(a: Rect, b: Rect, tolerancePx = 1): boolean {
  return !(
    a.right <= b.left + tolerancePx ||
    a.left >= b.right - tolerancePx ||
    a.bottom <= b.top + tolerancePx ||
    a.top >= b.bottom - tolerancePx
  )
}

function overlapArea(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
    height: Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
  }
}

async function getVisibleRect(locator: Locator, name: string): Promise<Rect> {
  await expect(locator, `${name} should be visible`).toBeVisible()
  const box = await locator.boundingBox()
  expect(box, `${name} should have a bounding box`).not.toBeNull()
  return toRect(box!)
}

function expectInsideViewport(
  rect: Rect,
  viewport: { width: number; height: number },
  name: string,
): void {
  expect(rect.left, `${name} left >= 0`).toBeGreaterThanOrEqual(-1)
  expect(rect.top, `${name} top >= 0`).toBeGreaterThanOrEqual(-1)
  expect(rect.right, `${name} right <= ${viewport.width}`).toBeLessThanOrEqual(
    viewport.width + 1,
  )
  expect(rect.bottom, `${name} bottom <= ${viewport.height}`).toBeLessThanOrEqual(
    viewport.height + 1,
  )
}

function expectNoOverlap(
  a: Rect,
  aName: string,
  b: Rect,
  bName: string,
  soft = false,
): void {
  const area = overlapArea(a, b)
  const assertion = soft ? expect.soft : expect
  assertion(
    rectsOverlap(a, b),
    `${aName} (${Math.round(a.left)},${Math.round(a.top)}-${Math.round(a.right)},${Math.round(a.bottom)}) ` +
      `overlaps ${bName} (${Math.round(b.left)},${Math.round(b.top)}-${Math.round(b.right)},${Math.round(b.bottom)}) ` +
      `by ${Math.round(area.width)}x${Math.round(area.height)}px`,
  ).toBe(false)
}

function attachGuards(page: Page) {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const externalRequests: string[] = []
  const localRequests: { url: string; status: number }[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text())
    }
  })

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  page.on('response', (res) => {
    const url = res.url()
    if (url.startsWith(baseOrigin)) {
      localRequests.push({ url, status: res.status() })
    }
  })

  const installNetworkBlock = async () => {
    await page.route('**/*', async (route) => {
      const url = route.request().url()
      if (
        url.startsWith(baseOrigin) ||
        url.startsWith('data:') ||
        url.startsWith('blob:')
      ) {
        await route.continue()
      } else {
        externalRequests.push(url)
        await route.abort('blockedbyclient')
      }
    })
  }

  const assertClean = () => {
    expect(externalRequests, 'unexpected external network requests').toEqual([])
    expect(pageErrors, 'uncaught page errors').toEqual([])
    expect(consoleErrors, 'unexpected console errors').toEqual([])
  }

  return {
    installNetworkBlock,
    assertClean,
    consoleErrors,
    pageErrors,
    externalRequests,
    localRequests,
  }
}

async function waitForRoundReady(page: Page): Promise<void> {
  await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing', {
    timeout: 10_000,
  })
  await expect(page.locator('.campus-map__loading')).toHaveCount(0)
  await expect(page.locator('.timer-pill__round')).toHaveText('Round 1 of 1')
  await expect(page.locator('.timer-pill__time')).toContainText(/^\d:\d{2}$/)
  await expect(page.locator('.scene-photo-img')).toHaveAttribute('data-loaded', 'true')
  await page.waitForTimeout(220)
}

async function clickMapOffset(
  page: Page,
  offsetXFraction: number,
  offsetYFraction: number,
): Promise<void> {
  const mapEl = page.locator('.campus-map__canvas.leaflet-container')
  const box = await mapEl.boundingBox()
  expect(box, 'map container bounding box').not.toBeNull()
  await page.mouse.click(
    box!.x + box!.width * offsetXFraction,
    box!.y + box!.height * offsetYFraction,
  )
}

async function getGuessMarkerTip(page: Page): Promise<{ x: number; y: number }> {
  const shape = page.locator('.campus-map__marker--you .campus-map__marker-shape')
  await expect(shape).toBeVisible()
  const box = await shape.boundingBox()
  expect(box, 'guess marker bounding box').not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height }
}

function parseNumber(text: string): number {
  const match = text.replaceAll(',', '').match(/\d+/)
  expect(match, `expected integer in "${text}"`).not.toBeNull()
  return Number(match![0])
}

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
})

test.describe('M1 AggieGuessr browser QA suite', () => {
  test('1. homepage stays idle with no timer and shows cover, title, tagline, rules, and Start game CTA', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)

    const coverImg = page.locator('.home-screen__bg')
    await expect(coverImg).toBeVisible()
    const naturalWidth = await coverImg.evaluate((el: HTMLImageElement) => el.naturalWidth)
    expect(naturalWidth, 'homepage cover image should load').toBeGreaterThan(0)

    await expect(page.locator('.home-header')).toContainText('AggieGuessr')
    await expect(page.getByRole('heading', { name: 'How well do you know Davis?' })).toBeVisible()
    await page.getByRole('button', { name: 'How to play' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await page.getByRole('button', { name: 'How to play' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.mouse.click(10, 10)
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByText(/1 round · 2 minutes/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start game' })).toBeVisible()

    // No active timer or game HUD while idle on homepage
    await expect(page.locator('.timer-pill')).toHaveCount(0)
    await expect(page.locator('.game-stage')).toHaveCount(0)

    // Stay idle briefly and verify timer still does not appear
    await page.waitForTimeout(1_000)
    await expect(page.locator('.timer-pill')).toHaveCount(0)
    await expect(page.locator('.home-screen')).toBeVisible()

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-home-1440x900.png') })
    guards.assertClean()
  })

  test('2. double-clicking Start game starts exactly 1 run (Round 1 of 1) cleanly', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).dblclick()

    await waitForRoundReady(page)
    await expect(page.locator('.game-stage')).toHaveCount(1)
    await expect(page.locator('.brand')).toHaveCount(0)
    await expect(page.locator('.timer-pill__round')).toHaveCount(1)
    await expect(page.locator('.timer-pill__round')).toHaveText('Round 1 of 1')
    await expect(page.locator('.home-screen')).toHaveCount(0)
    await expect(page.locator('.error-banner')).toHaveCount(0)

    guards.assertClean()
  })

  test('3. map renders local GeoJSON with zero external requests and ODbL attribution in compact and expanded modes', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    const geojsonRes = guards.localRequests.find((r) =>
      r.url.includes('/map/uc-davis.geojson'),
    )
    expect(geojsonRes, 'local uc-davis.geojson should be fetched').toBeDefined()
    expect(geojsonRes!.status).toBe(200)

    // Verify local vector canvas & labels rendered
    const canvasCount = await page.locator('.campus-map__canvas canvas').count()
    expect(canvasCount, 'Leaflet canvas layer should render').toBeGreaterThan(0)
    const labelCount = await page.locator('.campus-map__labels .campus-map__label').count()
    expect(labelCount, 'GeoJSON labels should render').toBeGreaterThan(0)

    // Compact mode attribution (minimal OSM link)
    const attribution = page.locator('.campus-map__attribution')
    await expect(attribution).toBeVisible()
    await expect(attribution).toContainText('OpenStreetMap contributors')
    await expect(attribution.locator('a')).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/copyright',
    )

    // Expanded mode attribution
    await page.getByRole('button', { name: 'Expand map' }).click()
    await expect(page.locator('.campus-map')).toHaveClass(/campus-map--expanded/)
    await expect(attribution).toBeVisible()
    await expect(attribution).toContainText('OpenStreetMap contributors')

    // Verify zero tile <img> elements from external hosts
    const tileSrcs = await page
      .locator('.leaflet-tile')
      .evaluateAll((els) => els.map((el) => el.getAttribute('src') ?? ''))
    expect(tileSrcs, 'no external raster tiles should be used').toEqual([])

    guards.assertClean()
  })

  test('4. dragging and zooming the map does not place a pin and Submit stays disabled', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    const submitBtn = page.getByRole('button', { name: 'Tap the map to place a pin' })
    await expect(submitBtn).toBeDisabled()
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)

    // Drag across the compact map
    const mapBox = await page.locator('.campus-map__canvas.leaflet-container').boundingBox()
    expect(mapBox).not.toBeNull()
    const startX = mapBox!.x + mapBox!.width * 0.6
    const startY = mapBox!.y + mapBox!.height * 0.6
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX - 70, startY - 40, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(150)

    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)
    await expect(submitBtn).toBeDisabled()

    // Zoom in and out via Leaflet zoom buttons
    await page.locator('.leaflet-control-zoom-in').click()
    await page.waitForTimeout(100)
    await page.locator('.leaflet-control-zoom-out').click()
    await page.waitForTimeout(100)

    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)
    await expect(submitBtn).toBeDisabled()

    // Wheel zoom over the map
    await page.mouse.move(mapBox!.x + mapBox!.width * 0.5, mapBox!.y + mapBox!.height * 0.5)
    await page.mouse.wheel(0, -180)
    await page.waitForTimeout(150)

    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)
    await expect(submitBtn).toBeDisabled()

    guards.assertClean()
  })

  test('5. placing a pin enables Submit and clicking elsewhere replaces the pin', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    const placePinBtn = page.getByRole('button', { name: 'Tap the map to place a pin' })
    await expect(placePinBtn).toBeDisabled()

    await clickMapOffset(page, 0.3, 0.4)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)
    const submitBtn = page.getByRole('button', { name: 'Submit guess' })
    await expect(submitBtn).toBeEnabled()
    await expect(page.getByText(/Pin placed/)).toBeVisible()
    const firstPos = await getGuessMarkerTip(page)

    // Replace the pin by clicking a distinct spot
    await clickMapOffset(page, 0.72, 0.65)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)
    await expect(submitBtn).toBeEnabled()
    const secondPos = await getGuessMarkerTip(page)

    const movedPx = Math.hypot(secondPos.x - firstPos.x, secondPos.y - firstPos.y)
    expect(movedPx, 'pin should move to the newly clicked position').toBeGreaterThan(40)

    guards.assertClean()
  })

  test('6. expanding map toggles fullscreen preserving pin and zoom; Escape collapses and restores focus', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    // Zoom in twice so zoom level differs from default fitBounds
    await page.locator('.leaflet-control-zoom-in').click()
    await page.locator('.leaflet-control-zoom-in').click()
    await page.waitForTimeout(200)

    // Place pin at exact map center so we can verify center & zoom stay aligned across toggle
    await page.getByRole('button', { name: 'Pin map center' }).click()
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)

    const labelsBefore = await page
      .locator('.campus-map__labels .campus-map__label')
      .allTextContents()

    const expandBtn = page.getByRole('button', { name: 'Expand map' })
    await expandBtn.click()

    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'true')
    await expect(page.locator('.campus-map')).toHaveClass(/campus-map--expanded/)

    const mapRect = await getVisibleRect(page.locator('.campus-map'), 'expanded map')
    expect(mapRect.width).toBeGreaterThanOrEqual(1438)
    expect(mapRect.height).toBeGreaterThanOrEqual(898)

    // Wait for ResizeObserver + setTimeout(180) stabilization
    await page.waitForTimeout(300)

    // Pin tip must still exist and sit at the expanded map center
    const expandedPin = await getGuessMarkerTip(page)
    expect(Math.abs(expandedPin.x - (mapRect.left + mapRect.width / 2))).toBeLessThan(6)
    expect(Math.abs(expandedPin.y - (mapRect.top + mapRect.height / 2))).toBeLessThan(6)

    // Wait until zoom-in disabled state check confirms zoom didn't reset down to min/fitBounds
    const zoomInBtn = page.locator('.leaflet-control-zoom-in')
    const zoomInDisabledExpanded = await zoomInBtn.getAttribute('aria-disabled')

    // Escape collapses and restores focus to the expand button
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)

    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'false')
    await expect(page.locator('.campus-map')).not.toHaveClass(/campus-map--expanded/)
    await expect(page.getByRole('button', { name: 'Expand map' })).toBeFocused()

    // Pin remains centered in compact map too
    const compactRect = await getVisibleRect(page.locator('.campus-map'), 'compact map')
    const compactPin = await getGuessMarkerTip(page)
    expect(Math.abs(compactPin.x - (compactRect.left + compactRect.width / 2))).toBeLessThan(6)
    expect(Math.abs(compactPin.y - (compactRect.top + compactRect.height / 2))).toBeLessThan(6)

    const zoomInDisabledCompact = await zoomInBtn.getAttribute('aria-disabled')
    expect(zoomInDisabledCompact).toBe(zoomInDisabledExpanded)

    const labelsAfter = await page
      .locator('.campus-map__labels .campus-map__label')
      .allTextContents()
    expect(labelsAfter.length).toBeGreaterThan(0)
    // With center and zoom preserved, the compact label set should still overlap heavily with before
    const sharedLabels = labelsAfter.filter((name) => labelsBefore.includes(name))
    expect(sharedLabels.length, 'labels should remain consistent after expand/collapse').toBeGreaterThan(0)

    guards.assertClean()
  })

  test('7a. submitting a distant guess reveals Mrak Hall across Lake Spafford, distance, <1000 pts, locks inputs, focuses See results, and matches Recap', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    // Place a pin on west campus (inside bounds, clear of top-left zoom control, distant from Mrak Hall)
    await clickMapOffset(page, 0.25, 0.32)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)

    await page.getByRole('button', { name: 'Submit guess' }).click()

    const revealPanel = page.locator('.reveal-panel')
    await expect(revealPanel).toBeVisible()
    await expect(revealPanel).toContainText('Mrak Hall across Lake Spafford')
    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'true')
    await expect(page.locator('.campus-map')).toHaveClass(/campus-map--expanded/)

    const leadText = (await revealPanel.locator('.reveal-panel__lead').textContent()) ?? ''
    expect(leadText).toMatch(/[\d,]+\s*m away\s*·\s*[\d,]+\s*\/\s*1,000 points/)
    const [distancePart, pointsPart] = leadText.split('·')
    const distanceM = parseNumber(distancePart)
    const points = parseNumber(pointsPart)
    expect(distanceM, 'distant pin should be > 200 m away').toBeGreaterThan(200)
    expect(points, 'distant pin should score < 1,000 points').toBeLessThan(1_000)

    // "See results" receives focus immediately upon reveal
    const seeResultsBtn = page.getByRole('button', { name: 'See results' })
    await expect(seeResultsBtn).toBeFocused()

    // Timer stops and inputs are locked
    await expect(page.locator('.timer-pill__status')).toHaveText('Stopped')
    await expect(page.getByRole('button', { name: 'Submit guess' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Pin map center' })).toHaveCount(0)

    // Clicking map during reveal does not alter result or add extra guess markers
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)
    await expect(page.locator('.campus-map__marker--start')).toHaveCount(1)
    await page.locator('.campus-map__canvas').click({ position: { x: 600, y: 240 } })
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)
    await expect(revealPanel.locator('.reveal-panel__lead')).toHaveText(leadText)

    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-reveal-1440x900.png') })

    // Verify player can collapse reveal map to inspect the original photo and re-open it
    await page.getByRole('button', { name: 'View photo' }).click()
    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'false')
    await expect(page.locator('.scene-layer')).not.toHaveAttribute('inert', '')
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-reveal-photo-1440x900.png') })
    await page.getByRole('button', { name: 'View map' }).click()
    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'true')

    // Verify reveal lead (distance + points) is not scrolled out of view and CTA is not squished
    const panelBox = await revealPanel.boundingBox()
    const leadBox = await revealPanel.locator('.reveal-panel__lead').boundingBox()
    const btnBox = await seeResultsBtn.boundingBox()
    expect.soft(panelBox && leadBox ? leadBox.y >= panelBox.y - 1 : false, 'reveal lead should not be clipped above scroll fold').toBe(true)
    expect.soft(btnBox ? btnBox.height : 0, 'See results button should not be vertically squished (< 40px)').toBeGreaterThanOrEqual(40)

    await seeResultsBtn.click()
    await expect(page.locator('.recap-screen')).toBeVisible()
    await expect(page.locator('.brand')).toHaveCount(0)

    const formattedDist = new Intl.NumberFormat('en-US').format(distanceM)
    const formattedPts = new Intl.NumberFormat('en-US').format(points)
    const row = page.locator('.recap-table tbody tr').first()
    await expect(row).toContainText('1')
    await expect(row).toContainText('Mrak Hall across Lake Spafford')
    await expect(row).toContainText(`${formattedDist} m`)
    await expect(row).toContainText(`${formattedPts} pts`)
    await expect(row.getByRole('button')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.recap-map .campus-map__marker--you')).toHaveCount(1)
    await expect(page.locator('.recap-score__value')).toContainText(
      `${formattedPts} / 1,000`,
    )

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-recap-1440x900.png') })
    guards.assertClean()
  })

  test('7b. submitting while expanded keeps map expanded, and clicking near Mrak Hall / Lake Spafford scores higher than a distant pin', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    await page.getByRole('button', { name: 'Expand map' }).click()
    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'true')
    await page.waitForTimeout(250)

    // Zoom in (+1.0 total with smooth 0.5 zoomDelta) so Lake Spafford / Mrak Hall labels are easily clickable
    await page.locator('.leaflet-control-zoom-in').click()
    await page.waitForTimeout(180)
    await page.locator('.leaflet-control-zoom-in').click()
    await page.waitForTimeout(250)

    const targetLabel = page
      .locator('.campus-map__labels .campus-map__label')
      .filter({ hasText: /^(Mrak Hall|Lake Spafford)$/ })
      .first()
    await expect(targetLabel, 'Mrak Hall or Lake Spafford label should render on map').toBeVisible()
    const labelBox = await targetLabel.boundingBox()
    expect(labelBox).not.toBeNull()
    await page.mouse.click(labelBox!.x + labelBox!.width / 2, labelBox!.y + labelBox!.height / 2)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)

    await page.getByRole('button', { name: 'Submit guess' }).click()
    await expect(page.locator('.reveal-panel')).toBeVisible()
    await expect(page.locator('.reveal-panel')).toContainText('Mrak Hall across Lake Spafford')

    // Expanded state is preserved after submitting while expanded
    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'true')
    await expect(page.locator('.campus-map')).toHaveClass(/campus-map--expanded/)
    await expect(page.getByRole('button', { name: 'See results' })).toBeFocused()

    // Capture peak confetti burst, then wait for count-up animation to finish
    await page.waitForTimeout(280)
    await expect(page.locator('.reveal-confetti')).toBeVisible()
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-reveal-confetti-1440x900.png') })
    await page.waitForTimeout(420)

    const leadText = (await page.locator('.reveal-panel__lead').textContent()) ?? ''
    const [distancePart, pointsPart] = leadText.split('·')
    const distanceM = parseNumber(distancePart)
    const points = parseNumber(pointsPart)
    expect(distanceM, 'pin on Mrak Hall / Lake Spafford should be close (< 250 m)').toBeLessThan(250)
    expect(points, 'pin near Mrak Hall / Lake Spafford should score > 750 points').toBeGreaterThan(750)

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-reveal-expanded-1440x900.png') })
    guards.assertClean()
  })

  test('8. Play again resets cleanly to a fresh Round 1 of 1 with no stale pin or result', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    await clickMapOffset(page, 0.5, 0.5)
    await page.getByRole('button', { name: 'Submit guess' }).click()
    await page.getByRole('button', { name: 'See results' }).click()
    await expect(page.locator('.recap-screen')).toBeVisible()
    await expect(page.locator('.brand')).toHaveCount(0)

    await page.getByRole('button', { name: 'Play again' }).click()
    await waitForRoundReady(page)

    await expect(page.locator('.reveal-panel')).toHaveCount(0)
    await expect(page.locator('.recap-screen')).toHaveCount(0)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)
    await expect(page.locator('.campus-map__marker--start')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Tap the map to place a pin' })).toBeDisabled()
    await expect(page.locator('.timer-pill__round')).toHaveText('Round 1 of 1')
    await expect(page.locator('.timer-pill__status')).toHaveCount(0)
    await expect(page.locator('.map-dock')).toHaveAttribute('data-expanded', 'false')

    guards.assertClean()
  })

  test('9. timeout with NO pin shows "Time’s up · No guess" and 0 / 1,000 points with no distance in Reveal and Recap', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.clock.install()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    // Ensure no pin is placed
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)

    // Advance past 2:00 (120,000 ms)
    await page.clock.fastForward(122_000)

    const revealPanel = page.locator('.reveal-panel')
    await expect(revealPanel).toBeVisible()
    await expect(revealPanel).toContainText('Time’s up · No guess')
    await expect(revealPanel).toContainText('0 / 1,000 points')
    await expect(revealPanel).not.toContainText('m away')
    await expect(revealPanel).toContainText('Mrak Hall across Lake Spafford')
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)
    await expect(page.locator('.campus-map__marker--start')).toHaveCount(1)

    await page.getByRole('button', { name: 'See results' }).click()
    await expect(page.locator('.recap-screen')).toBeVisible()
    await expect(page.locator('.brand')).toHaveCount(0)
    const row = page.locator('.recap-table tbody tr').first()
    await expect(row).toContainText('No guess')
    await expect(row).not.toContainText(/\d+\s*m\b/)
    await expect(row).toContainText('0 pts')
    await expect(page.locator('.recap-map .campus-map__marker--start')).toHaveCount(1)
    await expect(page.locator('.recap-score__value')).toContainText('0 / 1,000')

    guards.assertClean()
  })

  test('10. timeout WITH pin shows "Time’s up · Submitted last pin" with distance and points', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.clock.install()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    await clickMapOffset(page, 0.35, 0.45)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)

    // Advance past 2:00
    await page.clock.fastForward(122_000)

    const revealPanel = page.locator('.reveal-panel')
    await expect(revealPanel).toBeVisible()
    await expect(revealPanel).toContainText('Time’s up · Submitted last pin')
    const leadText = (await revealPanel.locator('.reveal-panel__lead').textContent()) ?? ''
    expect(leadText).toMatch(/[\d,]+\s*m away\s*·\s*[\d,]+\s*\/\s*1,000 points/)
    const [distancePart, pointsPart] = leadText.split('·')
    const distanceM = parseNumber(distancePart)
    const points = parseNumber(pointsPart)
    expect(points).toBeLessThanOrEqual(1_000)

    await page.getByRole('button', { name: 'See results' }).click()
    const row = page.locator('.recap-table tbody tr').first()
    await expect(row).toContainText(`${new Intl.NumberFormat('en-US').format(distanceM)} m`)
    await expect(row).toContainText('(time’s up)')
    await expect(row).toContainText(`${new Intl.NumberFormat('en-US').format(points)} pts`)

    guards.assertClean()
  })

  test('11a. viewport 1440x900 compact and expanded layout checks (no overlap, all key controls visible)', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    const viewport = { width: 1440, height: 900 }
    await page.setViewportSize(viewport)

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-play-1440x900.png') })

    const timer = await getVisibleRect(page.locator('.timer-pill'), 'timer pill')
    const attribution = await getVisibleRect(
      page.locator('.campus-map__attribution'),
      'ODbL attribution',
    )
    const expandBtn = await getVisibleRect(
      page.getByRole('button', { name: 'Expand map' }),
      'expand button',
    )
    const submitBtn = await getVisibleRect(
      page.getByRole('button', { name: 'Tap the map to place a pin' }),
      'submit button',
    )
    const zoomControl = await getVisibleRect(
      page.locator('.leaflet-control-zoom'),
      'Leaflet zoom controls',
    )

    for (const [name, rect] of [
      ['timer', timer],
      ['attribution', attribution],
      ['expandBtn', expandBtn],
      ['submitBtn', submitBtn],
      ['zoomControl', zoomControl],
    ] as const) {
      expectInsideViewport(rect, viewport, name)
    }

    expectNoOverlap(timer, 'timer', expandBtn, 'expandBtn', true)
    expectNoOverlap(timer, 'timer', submitBtn, 'submitBtn', true)
    expectNoOverlap(attribution, 'attribution', submitBtn, 'submitBtn', true)
    expectNoOverlap(expandBtn, 'expandBtn', submitBtn, 'submitBtn', true)
    expectNoOverlap(expandBtn, 'expandBtn', zoomControl, 'zoomControl', true)

    const photoControls = page.locator('.scene-controls')
    const photoRect = await getVisibleRect(photoControls, 'photo scene controls')
    expectNoOverlap(photoRect, 'photoControls', timer, 'timer', true)
    expectNoOverlap(photoRect, 'photoControls', submitBtn, 'submitBtn', true)
    await expect(page.getByRole('button', { name: 'Reset view' })).toHaveCount(1)

    // Expanded mode at 1440x900
    await page.getByRole('button', { name: 'Expand map' }).click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-expanded-1440x900.png') })

    const expTimer = await getVisibleRect(page.locator('.timer-pill'), 'expanded timer')
    const expAttribution = await getVisibleRect(
      page.locator('.campus-map__attribution'),
      'expanded attribution',
    )
    const collapseBtn = await getVisibleRect(
      page.getByRole('button', { name: /Collapse map/ }),
      'collapse button',
    )
    const expSubmit = await getVisibleRect(
      page.getByRole('button', { name: 'Tap the map to place a pin' }),
      'expanded submit',
    )
    const expZoom = await getVisibleRect(
      page.locator('.leaflet-control-zoom'),
      'expanded Leaflet zoom controls',
    )

    for (const [name, rect] of [
      ['expTimer', expTimer],
      ['expAttribution', expAttribution],
      ['collapseBtn', collapseBtn],
      ['expSubmit', expSubmit],
      ['expZoom', expZoom],
    ] as const) {
      expectInsideViewport(rect, viewport, name)
    }

    expectNoOverlap(expTimer, 'expTimer', collapseBtn, 'collapseBtn', true)
    expectNoOverlap(expTimer, 'expTimer', expSubmit, 'expSubmit', true)
    expectNoOverlap(expAttribution, 'expAttribution', expSubmit, 'expSubmit', true)
    expectNoOverlap(collapseBtn, 'collapseBtn', expSubmit, 'expSubmit', true)
    expectNoOverlap(collapseBtn, 'collapseBtn', expZoom, 'expZoom', true)

    guards.assertClean()
  })

  test('11b. viewport 1024x600 compact, expanded, and reveal layout checks (no overlap, all key controls visible)', async ({
    page,
  }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    const viewport = { width: 1024, height: 600 }
    await page.setViewportSize(viewport)

    await page.goto(baseOrigin)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-home-1024x600.png') })

    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-play-1024x600.png') })

    const timer = await getVisibleRect(page.locator('.timer-pill'), 'timer pill')
    const attribution = await getVisibleRect(
      page.locator('.campus-map__attribution'),
      'ODbL attribution',
    )
    const expandBtn = await getVisibleRect(
      page.getByRole('button', { name: 'Expand map' }),
      'expand button',
    )
    const submitBtn = await getVisibleRect(
      page.getByRole('button', { name: 'Tap the map to place a pin' }),
      'submit button',
    )
    const zoomControl = await getVisibleRect(
      page.locator('.leaflet-control-zoom'),
      'Leaflet zoom controls',
    )

    for (const [name, rect] of [
      ['timer', timer],
      ['attribution', attribution],
      ['expandBtn', expandBtn],
      ['submitBtn', submitBtn],
      ['zoomControl', zoomControl],
    ] as const) {
      expectInsideViewport(rect, viewport, name)
    }

    expectNoOverlap(timer, 'timer', expandBtn, 'expandBtn', true)
    expectNoOverlap(timer, 'timer', submitBtn, 'submitBtn', true)
    expectNoOverlap(attribution, 'attribution', submitBtn, 'submitBtn', true)
    expectNoOverlap(expandBtn, 'expandBtn', submitBtn, 'submitBtn', true)
    expectNoOverlap(expandBtn, 'expandBtn', zoomControl, 'zoomControl', true)

    const photoControls = page.locator('.scene-controls')
    const photoRect = await getVisibleRect(photoControls, 'photo scene controls')
    expectNoOverlap(photoRect, 'photoControls', timer, 'timer', true)
    expectNoOverlap(photoRect, 'photoControls', submitBtn, 'submitBtn', true)
    await expect(page.getByRole('button', { name: 'Reset view' })).toHaveCount(1)

    // Expanded mode at 1024x600
    await page.getByRole('button', { name: 'Expand map' }).click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-expanded-1024x600.png') })

    const expTimer = await getVisibleRect(page.locator('.timer-pill'), 'expanded timer')
    const expAttribution = await getVisibleRect(
      page.locator('.campus-map__attribution'),
      'expanded attribution',
    )
    const collapseBtn = await getVisibleRect(
      page.getByRole('button', { name: /Collapse map/ }),
      'collapse button',
    )
    const expSubmit = await getVisibleRect(
      page.getByRole('button', { name: 'Tap the map to place a pin' }),
      'expanded submit',
    )
    const expZoom = await getVisibleRect(
      page.locator('.leaflet-control-zoom'),
      'expanded Leaflet zoom controls',
    )

    for (const [name, rect] of [
      ['expTimer', expTimer],
      ['expAttribution', expAttribution],
      ['collapseBtn', collapseBtn],
      ['expSubmit', expSubmit],
      ['expZoom', expZoom],
    ] as const) {
      expectInsideViewport(rect, viewport, name)
    }

    expectNoOverlap(expTimer, 'expTimer', collapseBtn, 'collapseBtn', true)
    expectNoOverlap(expTimer, 'expTimer', expSubmit, 'expSubmit', true)
    expectNoOverlap(expAttribution, 'expAttribution', expSubmit, 'expSubmit', true)
    expectNoOverlap(collapseBtn, 'collapseBtn', expSubmit, 'expSubmit', true)
    expectNoOverlap(collapseBtn, 'collapseBtn', expZoom, 'expZoom', true)

    // Collapse back, place pin, submit and capture Reveal screenshot at 1024x600
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    await clickMapOffset(page, 0.35, 0.45)
    await page.getByRole('button', { name: 'Submit guess' }).click()
    await expect(page.locator('.reveal-panel')).toBeVisible()
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'qa-reveal-1024x600.png') })

    guards.assertClean()
  })

  test('12. refresh clears run state back to homepage', async ({ page }) => {
    const guards = attachGuards(page)
    await guards.installNetworkBlock()
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(baseOrigin)
    await page.getByRole('button', { name: 'Start game' }).click()
    await waitForRoundReady(page)
    await clickMapOffset(page, 0.5, 0.5)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(1)

    await page.reload()

    await expect(page.locator('.home-screen')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start game' })).toBeVisible()
    await expect(page.locator('.timer-pill')).toHaveCount(0)
    await expect(page.locator('.game-stage')).toHaveCount(0)
    await expect(page.locator('.campus-map__marker--you')).toHaveCount(0)

    guards.assertClean()
  })
})
