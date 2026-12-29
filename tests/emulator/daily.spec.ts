import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { getPacificDateKey } from '../../shared/daily'

test.beforeAll(() => {
  if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
    throw new Error('Run with the local Firestore emulator')
  }
  execFileSync(process.execPath, [
    'scripts/publish-daily.ts', '--catalog', 'content/catalog.fixture.json',
    '--project', 'demo-aggieguessr', '--start', getPacificDateKey(Date.now()),
    '--days', '2', '--min-runway', '1',
  ])
})

test('new player completes five callable rounds and reopens cached results', async ({ page }) => {
  const calls: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/demo-aggieguessr/us-west1/')) {
      calls.push(new URL(request.url()).pathname.split('/').pop()!)
    }
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await expect(button('Start game')).toBeEnabled()
  expect(calls).toEqual(['getDaily'])
  await button('Start game').click()
  for (let i = 0; i < 5; i++) {
    await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing')
    await page.locator('.campus-map__canvas').click()
    await button('Submit guess').click()
    await button(i < 4 ? 'Next round' : 'See results').click()
  }
  await expect(page.locator('.results-gallery button')).toHaveCount(5)
  const finishedAt = Date.now()
  await page.clock.setFixedTime(finishedAt + 120_000)
  await page.reload()
  await button('View results').click()
  await expect(page.locator('.results-gallery button')).toHaveCount(5)
  expect(calls).toEqual(['getDaily', ...Array(5).fill(['beginRound', 'submitRound']).flat()])
  // Reopening the cache must not renew the five-minute statistics TTL.
  await page.clock.setFixedTime(finishedAt + 310_000)
  await page.reload()
  await expect(button('View results')).toBeEnabled()
  expect(calls.filter(name => name === 'getDaily')).toHaveLength(2)
  expect(errors).toEqual([])
})

test('a failed timeout reconciliation waits for explicit retry', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  await page.getByRole('button', { name: 'Start game' }).click()
  const stage = page.locator('.game-stage')
  await expect(stage).toHaveAttribute('data-phase', 'guessing')
  let submits = 0
  await page.route('**/submitRound', route => {
    submits++
    return route.fulfill({ status: 400, json: {
      error: { status: 'FAILED_PRECONDITION', details: { code: 'stale_day' } },
    } })
  })
  await page.route('**/getDaily', route => route.fulfill({ status: 403, json: {
    error: { status: 'PERMISSION_DENIED', message: 'Sync unavailable' },
  } }))
  await page.clock.fastForward(121_000)
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeVisible()
  await page.clock.runFor(2_000)
  expect(submits).toBe(1)
  await page.unroute('**/submitRound')
  await page.unroute('**/getDaily')
  // Only the browser clock advanced. Reconcile to the still-active server timer.
  const refreshed = page.waitForResponse('**/getDaily')
  await retry.click()
  await refreshed
  await expect(retry).toBeHidden()
  await page.locator('.campus-map__canvas').click()
  await page.getByRole('button', { name: 'Submit guess' }).click()
  await expect(stage).toHaveAttribute('data-phase', 'revealed')
})

test('a late receipt cannot replace the next daily game', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  const start = page.getByRole('button', { name: 'Start game' })
  await page.route('**/beginRound', async route => {
    const response = await route.fetch()
    const body = await response.json()
    body.result.resetAtMs = body.result.serverTimeMs + 10_000
    await route.fulfill({ response, json: body })
  })
  await start.click()
  await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing')
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let received = false
  await page.route('**/submitRound', async route => {
    const response = await route.fetch()
    received = true
    await pending
    await route.fulfill({ response })
  })
  await page.locator('.campus-map__canvas').click()
  await page.getByRole('button', { name: 'Submit guess' }).click()
  await expect.poll(() => received).toBe(true)
  await page.route('**/getDaily', async route => {
    const response = await route.fetch()
    const body = await response.json()
    const result = body.result
    Object.assign(result, {
      day: getPacificDateKey(result.resetAtMs), serverTimeMs: result.resetAtMs,
      resetAtMs: result.resetAtMs + 86_400_000, status: 'not_started',
      currentIndex: 0, results: [], totalScore: 0, revision: 'next-day',
    })
    await route.fulfill({ response, json: body })
  })
  await page.clock.fastForward(11_000)
  await expect(start).toBeVisible()
  const receipt = page.waitForResponse('**/submitRound')
  release()
  await receipt
  await page.clock.runFor(1000)
  await expect(start).toBeEnabled()
})

test('StrictMode keeps a second tab in sync after a round', async ({ page, context }) => {
  await page.goto('/')
  const start = page.getByRole('button', { name: 'Start game' })
  await expect(start).toBeEnabled()
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('button', { name: 'Start game' })).toBeEnabled()
  await start.click()
  await expect(page.locator('.game-stage')).toHaveAttribute('data-phase', 'guessing')
  await page.locator('.campus-map__canvas').click()
  await page.getByRole('button', { name: 'Submit guess' }).click()
  await expect(other.getByRole('button', { name: 'Resume round 2' })).toBeEnabled()
})

test('home shows the ten-minute warning without another server call', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.install()
  let calls = 0
  await page.route('**/getDaily', async route => {
    calls++
    const response = await route.fetch()
    const body = await response.json()
    body.result.resetAtMs = body.result.serverTimeMs + 610_000
    await route.fulfill({ response, json: body })
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Start game' })).toBeEnabled()
  const warning = page.locator('.home-screen__warning')
  await expect(warning).toBeHidden()
  await page.clock.fastForward(12_000)
  await expect(warning).toBeVisible()
  expect(calls).toBe(1)
})
