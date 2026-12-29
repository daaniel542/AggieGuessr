import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./Recap', () => ({
  Recap: () => null,
}))

import {
  computeDailyStatsSummary,
  formatPacificResetLabel,
  type DailyStatsSummary,
} from '../../shared/daily'
import type { RecapProps, RoundResult } from '../contracts'
import { Results } from './Results'
import {
  buildDistributionAriaLabel,
  buildFittedCurveSamples,
  classifyDistributionState,
  formatDifferenceLabel,
  formatResetNotice,
  formatShareText,
  formatStatsUpdatedTime,
} from './resultsMath'

const TEST_BOUNDS = {
  south: 38.526,
  west: -121.772,
  north: 38.548,
  east: -121.734,
}

const SAMPLE_RESULTS: readonly RoundResult[] = [
  {
    roundId: 'round-1',
    roundNumber: 1,
    label: 'Secret Memorial Union Quad',
    kind: 'photo',
    startPoint: { lat: 38.542, lng: -121.749 },
    guessPoint: { lat: 38.542, lng: -121.749 },
    distanceMeters: 12,
    points: 1000,
    reason: 'manual',
    revealNote: 'Hidden patio note',
  },
  {
    roundId: 'round-2',
    roundNumber: 2,
    label: 'Shields Library North Door',
    kind: 'photo',
    startPoint: { lat: 38.539, lng: -121.749 },
    guessPoint: { lat: 38.54, lng: -121.749 },
    distanceMeters: 110,
    points: 910,
    reason: 'manual',
  },
  {
    roundId: 'round-3',
    roundNumber: 3,
    label: 'Mrak Hall Steps',
    kind: 'photo',
    startPoint: { lat: 38.537, lng: -121.747 },
    guessPoint: { lat: 38.539, lng: -121.747 },
    distanceMeters: 220,
    points: 800,
    reason: 'manual',
  },
  {
    roundId: 'round-4',
    roundNumber: 4,
    label: 'Silo Patio',
    kind: 'walk',
    startPoint: { lat: 38.538, lng: -121.753 },
    guessPoint: { lat: 38.54, lng: -121.753 },
    distanceMeters: 220,
    points: 800,
    reason: 'timeout_with_pin',
  },
  {
    roundId: 'round-5',
    roundNumber: 5,
    label: 'Egghead Bench',
    kind: 'photo',
    startPoint: { lat: 38.541, lng: -121.751 },
    guessPoint: null,
    distanceMeters: null,
    points: 700,
    reason: 'timeout_no_pin',
  },
]

const BASE_PROPS: RecapProps = {
  bounds: TEST_BOUNDS,
  photosByRound: {},
  results: SAMPLE_RESULTS,
  totalScore: 4210,
  maxScore: 5000,
  credits: [],
}

function makeStats(count: number, mean: number, standardDeviation: number, updatedAtMs = 1_798_560_000_000): DailyStatsSummary {
  const sum = count * mean
  const sumSquares = count * (standardDeviation * standardDeviation + mean * mean)
  return {
    count,
    sum,
    sumSquares,
    mean,
    standardDeviation,
    updatedAtMs,
  }
}

const FORBIDDEN_PATTERNS = [
  /percentile/i,
  /histogram/i,
  /observed frequency/i,
  /\bbucket\b/i,
  /\bbins\b/i,
  /top\s+\d+%/i,
  /better than\s+\d+%/i,
]

function assertNoForbiddenLanguage(markup: string) {
  for (const pattern of FORBIDDEN_PATTERNS) {
    expect(markup).not.toMatch(pattern)
  }
}

describe('classifyDistributionState', () => {
  it('defaults to unavailable when stats and statsState are omitted', () => {
    expect(classifyDistributionState({})).toEqual({
      kind: 'unavailable',
      reason: 'unavailable',
      isSample: false,
      isCached: false,
      updatedAtMs: null,
    })
  })

  it('distinguishes loading, unavailable, and zero-count empty states', () => {
    expect(classifyDistributionState({ statsState: 'loading', stats: null }).kind).toBe('unavailable')
    expect(classifyDistributionState({ statsState: 'loading', stats: null })).toMatchObject({
      reason: 'loading',
      isSample: false,
    })

    const emptyStats = computeDailyStatsSummary({ count: 0, sum: 0, sumSquares: 0, updatedAtMs: 1000 })
    expect(classifyDistributionState({ statsState: 'ready', stats: emptyStats })).toMatchObject({
      kind: 'unavailable',
      reason: 'empty',
      updatedAtMs: 1000,
    })

    expect(classifyDistributionState({ statsState: 'sample', stats: null })).toMatchObject({
      kind: 'unavailable',
      reason: 'empty',
      isSample: true,
    })
  })

  it('classifies 1-9 completions as early regardless of deviation', () => {
    for (const count of [1, 5, 9]) {
      const model = classifyDistributionState({
        statsState: 'ready',
        stats: makeStats(count, 2500, 500),
      })
      expect(model).toMatchObject({ kind: 'early', count, mean: 2500, isCached: false, isSample: false })
    }
  })

  it('classifies 10+ completions with zero spread as zero-spread', () => {
    const model = classifyDistributionState({
      statsState: 'ready',
      stats: makeStats(10, 3000, 0),
    })
    expect(model).toMatchObject({
      kind: 'zero-spread',
      count: 10,
      mean: 3000,
      standardDeviation: 0,
    })
  })

  it('classifies 10+ completions with positive spread as curve', () => {
    const model = classifyDistributionState({
      statsState: 'ready',
      stats: makeStats(10, 3200, 650),
    })
    expect(model).toMatchObject({
      kind: 'curve',
      count: 10,
      mean: 3200,
      standardDeviation: 650,
    })
  })

  it('preserves stale cached stats when statsState is unavailable', () => {
    const model = classifyDistributionState({
      statsState: 'unavailable',
      stats: makeStats(24, 3100, 400, 1_798_550_000_000),
      statsUpdatedAtMs: 1_798_560_000_000,
    })
    expect(model).toMatchObject({
      kind: 'curve',
      isCached: true,
      updatedAtMs: 1_798_560_000_000,
    })
  })

  it('returns unavailable if 10+ stats have invalid standardDeviation', () => {
    const malformed: DailyStatsSummary = {
      count: 15,
      sum: 45000,
      sumSquares: 0,
      mean: 3000,
      standardDeviation: null,
      updatedAtMs: 1_798_560_000_000,
    }
    expect(classifyDistributionState({ statsState: 'ready', stats: malformed }).kind).toBe('unavailable')
  })
})

describe('buildFittedCurveSamples', () => {
  it('returns empty array for zero, negative, or non-finite deviation', () => {
    expect(buildFittedCurveSamples(2500, 0)).toEqual([])
    expect(buildFittedCurveSamples(2500, -100)).toEqual([])
    expect(buildFittedCurveSamples(2500, Number.NaN)).toEqual([])
    expect(buildFittedCurveSamples(2500, Number.POSITIVE_INFINITY)).toEqual([])
    expect(buildFittedCurveSamples(Number.NaN, 500)).toEqual([])
  })

  it('explicitly includes mean with relative height 1 for narrow curves', () => {
    const mean = 3123.4
    const deviation = 5
    const samples = buildFittedCurveSamples(mean, deviation)
    expect(samples.length).toBeGreaterThan(201)
    expect(samples[0].x).toBe(0)
    expect(samples[samples.length - 1].x).toBe(5000)

    const peak = samples.find((p) => p.x === mean)
    expect(peak).toEqual({ x: mean, y: 1 })

    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i].x).toBeGreaterThan(samples[i - 1].x)
      expect(samples[i].y).toBeGreaterThanOrEqual(0)
      expect(samples[i].y).toBeLessThanOrEqual(1)
    }

    const oneSigma = samples.find((p) => Math.abs(p.x - (mean + deviation)) < 1e-9)
    expect(oneSigma).toBeDefined()
    expect(oneSigma!.y).toBeCloseTo(Math.exp(-0.5), 10)
  })
})

describe('formatDifferenceLabel', () => {
  it('formats signed positive, negative, singular, and exact match labels', () => {
    expect(formatDifferenceLabel(4200, 3200)).toEqual({
      direction: 'above',
      signed: '+1,000',
      description: '1,000 points above today’s average',
    })
    expect(formatDifferenceLabel(2750, 3200)).toEqual({
      direction: 'below',
      signed: '−450',
      description: '450 points below today’s average',
    })
    expect(formatDifferenceLabel(3201, 3200)).toEqual({
      direction: 'above',
      signed: '+1',
      description: '1 point above today’s average',
    })
    expect(formatDifferenceLabel(3200, 3200)).toEqual({
      direction: 'match',
      signed: '0',
      description: 'Exact match with today’s average',
    })
  })

  it('uses full precision for direction when |diff| < 0.5', () => {
    expect(formatDifferenceLabel(3200, 3200.4)).toEqual({
      direction: 'below',
      signed: '−<1',
      description: 'Less than 1 point below today’s average',
    })
    expect(formatDifferenceLabel(3200.3, 3200)).toEqual({
      direction: 'above',
      signed: '+<1',
      description: 'Less than 1 point above today’s average',
    })
  })

  it('uses sample and cached reference copy when requested', () => {
    expect(formatDifferenceLabel(3500, 3200, { isSample: true }).description).toContain('sample average')
    expect(formatDifferenceLabel(3500, 3200, { isCached: true }).description).toContain('cached average')
  })
})

describe('formatShareText', () => {
  it('includes day key and scores only without leaking location names or notes', () => {
    const text = formatShareText({
      totalScore: 4210,
      maxScore: 5000,
      results: SAMPLE_RESULTS,
      day: '2026-12-29',
    })
    expect(text).toBe('AggieGuessr · 2026-12-29 · 4,210 / 5,000 points\n1,000 · 910 · 800 · 800 · 700')
    for (const round of SAMPLE_RESULTS) {
      expect(text).not.toContain(round.label)
      if (round.revealNote) expect(text).not.toContain(round.revealNote)
    }
  })

  it('omits day segment when day is missing or blank', () => {
    expect(formatShareText({ totalScore: 4210, maxScore: 5000, results: SAMPLE_RESULTS })).toBe(
      'AggieGuessr · 4,210 / 5,000 points\n1,000 · 910 · 800 · 800 · 700',
    )
    expect(formatShareText({ totalScore: 4210, maxScore: 5000, results: SAMPLE_RESULTS, day: '   ' })).toBe(
      'AggieGuessr · 4,210 / 5,000 points\n1,000 · 910 · 800 · 800 · 700',
    )
  })
})

describe('formatResetNotice', () => {
  it('uses formatPacificResetLabel when resetAtMs is finite and falls back otherwise', () => {
    const resetAtMs = Date.UTC(2026, 11, 30, 8, 0, 0)
    expect(formatResetNotice(resetAtMs)).toBe(`Next challenge at ${formatPacificResetLabel(resetAtMs)}`)
    expect(formatResetNotice(null)).toBe('Next challenge at midnight Pacific time')
    expect(formatResetNotice(undefined)).toBe('Next challenge at midnight Pacific time')
  })
})

describe('Results SSR rendering', () => {
  it('renders safe unavailable state by default with no fake sample data', () => {
    const html = renderToStaticMarkup(createElement(Results, BASE_PROPS))
    expect(html).toContain('4,210')
    expect(html).toContain('temporarily unavailable')
    expect(html).not.toContain('Sample data')
    expect(html).not.toContain('312 games')
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('NaN')
    expect(html).not.toMatch(/replay/i)
    assertNoForbiddenLanguage(html)
  })

  it('renders loading state without retry button and unavailable state with retry button', () => {
    const loadingHtml = renderToStaticMarkup(
      createElement(Results, { ...BASE_PROPS, statsState: 'loading', stats: null, onRetryStats: () => {} }),
    )
    expect(loadingHtml).toContain('Loading today’s scores')
    expect(loadingHtml).not.toContain('Retry')
    expect(loadingHtml).not.toContain('<svg')

    const unavailableHtml = renderToStaticMarkup(
      createElement(Results, { ...BASE_PROPS, statsState: 'unavailable', stats: null, onRetryStats: () => {} }),
    )
    expect(unavailableHtml).toContain('temporarily unavailable')
    expect(unavailableHtml).toContain('Retry')
    assertNoForbiddenLanguage(unavailableHtml)
  })

  it('renders cached stale stats with Last updated timestamp and Retry button', () => {
    const updatedAtMs = Date.UTC(2026, 11, 29, 18, 15, 0)
    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        statsState: 'unavailable',
        stats: makeStats(42, 3200, 650, updatedAtMs),
        statsUpdatedAtMs: updatedAtMs,
        onRetryStats: () => {},
      }),
    )
    expect(html).toContain(`Last updated ${formatStatsUpdatedTime(updatedAtMs)}`)
    expect(html).toContain('Cached snapshot')
    expect(html).toContain('Retry')
    expect(html).toContain('role="img"')
    expect(html).toContain('cached')
    assertNoForbiddenLanguage(html)
  })

  it('renders early-results state (1-9 games) without curve SVG or std dev', () => {
    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        statsState: 'ready',
        stats: makeStats(4, 3000, 500),
      }),
    )
    expect(html).toContain('4 games')
    expect(html).toContain('Average 3,000')
    expect(html).toContain('Early results · curve appears after 10 games')
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('Std. dev.')
    expect(html).toContain('+1,210')
    assertNoForbiddenLanguage(html)
  })

  it('renders zero-spread state (10+ games, std dev 0) with marker and no NaN or bell curve', () => {
    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        totalScore: 3000,
        statsState: 'ready',
        stats: makeStats(12, 3000, 0),
      }),
    )
    expect(html).toContain('12 games')
    expect(html).toContain('Average 3,000')
    expect(html).toContain('Std. dev. 0')
    expect(html).toContain('role="img"')
    expect(html).toContain('zero spread')
    expect(html).toContain('Exact match with today’s average')
    expect(html).not.toContain('<polyline')
    expect(html).not.toContain('NaN')
    assertNoForbiddenLanguage(html)
  })

  it('renders fitted normal curve state (10+ games, positive spread) with accessible label and signed diff', () => {
    const stats = makeStats(312, 3200, 650)
    const model = classifyDistributionState({ statsState: 'ready', stats })
    const expectedAria = buildDistributionAriaLabel(4210, model, 5000)

    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        statsState: 'ready',
        stats,
        resetAtMs: Date.UTC(2026, 11, 30, 8, 0, 0),
        day: '2026-12-29',
      }),
    )
    expect(html).toContain('312 games')
    expect(html).toContain('Average 3,200')
    expect(html).toContain('Std. dev. 650')
    expect(html).toContain('<polyline')
    expect(html).toContain('role="img"')
    expect(html).toContain(`aria-label="${expectedAria}"`)
    expect(html).toContain('+1,010')
    expect(html).toContain('You')
    expect(html).toContain(`Next challenge at ${formatPacificResetLabel(Date.UTC(2026, 11, 30, 8, 0, 0))}`)
    expect(html).not.toContain('Sample data')
    expect(html).not.toContain('NaN')
    assertNoForbiddenLanguage(html)
  })

  it('labels sample state explicitly when statsState is sample', () => {
    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        statsState: 'sample',
        stats: makeStats(50, 3200, 650),
      }),
    )
    expect(html).toContain('Sample data')
    expect(html).toContain('sample 50 completed games')
    assertNoForbiddenLanguage(html)
  })

  it('uses singular game wording when count is 1 and shows Updating when refreshing cached stats', () => {
    const oneGameHtml = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        statsState: 'ready',
        stats: makeStats(1, 4210, 0),
      }),
    )
    expect(oneGameHtml).toContain('1 game · Average 4,210')
    expect(oneGameHtml).not.toContain('1 games')
    expect(oneGameHtml).toContain('Exact match with today’s average')

    const refreshingHtml = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        statsState: 'loading',
        stats: makeStats(20, 3200, 650),
        onRetryStats: () => {},
      }),
    )
    expect(refreshingHtml).toContain('Updating…')
    expect(refreshingHtml).toContain('20 games')
    expect(refreshingHtml).not.toContain('Retry')
  })

  it('handles narrow curves centered at score boundaries without clipping or NaN', () => {
    const samples = buildFittedCurveSamples(5000, 1)
    expect(samples.find((p) => p.x === 5000)).toEqual({ x: 5000, y: 1 })
    for (const point of samples) {
      expect(Number.isFinite(point.x)).toBe(true)
      expect(Number.isFinite(point.y)).toBe(true)
    }

    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        totalScore: 5000,
        statsState: 'ready',
        stats: makeStats(15, 5000, 1),
      }),
    )
    expect(html).not.toContain('NaN')
    expect(html).toContain('Exact match with today’s average')
    assertNoForbiddenLanguage(html)
  })

  it('omits distribution section when maxScore is not 5000', () => {
    const html = renderToStaticMarkup(
      createElement(Results, {
        ...BASE_PROPS,
        totalScore: 800,
        maxScore: 1000,
        statsState: 'ready',
        stats: makeStats(50, 3200, 650),
      }),
    )
    expect(html).not.toContain('class="distribution"')
    expect(html).toContain('800')
    expect(html).toContain('/ 1,000 pts')
  })
})
