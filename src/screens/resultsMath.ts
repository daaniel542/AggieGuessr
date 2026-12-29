import {
  EARLY_RESULTS_MIN_COUNT,
  MAX_TOTAL_SCORE,
  PACIFIC_TIME_ZONE,
  formatPacificResetLabel,
  type DailyStatsSummary,
} from '../../shared/daily'
import type { RoundResult } from '../contracts'

const format = (value: number) => Math.round(value).toLocaleString('en-US')

const updatedTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

const CURVE_SAMPLE_COUNT = 200
const CURVE_SIGMA_OFFSETS = [-4, -3, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 3, 4]

export type StatsDisplayState = 'ready' | 'loading' | 'unavailable' | 'sample'

export interface CurveSample {
  readonly x: number
  readonly y: number
}

export type DistributionModel =
  | {
      readonly kind: 'unavailable'
      readonly reason: 'loading' | 'unavailable' | 'empty'
      readonly isSample: boolean
      readonly isCached: boolean
      readonly updatedAtMs: number | null
    }
  | {
      readonly kind: 'early'
      readonly count: number
      readonly mean: number
      readonly isSample: boolean
      readonly isCached: boolean
      readonly isRefreshing: boolean
      readonly updatedAtMs: number | null
    }
  | {
      readonly kind: 'zero-spread'
      readonly count: number
      readonly mean: number
      readonly standardDeviation: 0
      readonly isSample: boolean
      readonly isCached: boolean
      readonly isRefreshing: boolean
      readonly updatedAtMs: number | null
    }
  | {
      readonly kind: 'curve'
      readonly count: number
      readonly mean: number
      readonly standardDeviation: number
      readonly isSample: boolean
      readonly isCached: boolean
      readonly isRefreshing: boolean
      readonly updatedAtMs: number | null
    }

export interface DifferenceLabel {
  readonly direction: 'above' | 'below' | 'match'
  readonly signed: string
  readonly description: string
}

function toFiniteTimestamp(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function gameWord(count: number): string {
  return Math.round(count) === 1 ? 'game' : 'games'
}

export function formatStatsUpdatedTime(updatedAtMs: number): string {
  return updatedTimeFormatter.format(new Date(updatedAtMs))
}

export function formatResetNotice(resetAtMs?: number | null): string {
  if (typeof resetAtMs === 'number' && Number.isFinite(resetAtMs)) {
    return `Next challenge at ${formatPacificResetLabel(resetAtMs)}`
  }
  return 'Next challenge at midnight Pacific time'
}

export function classifyDistributionState(input: {
  stats?: DailyStatsSummary | null
  statsState?: StatsDisplayState
  statsUpdatedAtMs?: number | null
}): DistributionModel {
  const { stats, statsState, statsUpdatedAtMs } = input
  const resolvedState: StatsDisplayState = statsState ?? (stats ? 'ready' : 'unavailable')
  const isSample = resolvedState === 'sample'
  const updatedAtMs = toFiniteTimestamp(statsUpdatedAtMs) ?? toFiniteTimestamp(stats?.updatedAtMs)

  const hasUsableMean =
    stats !== null &&
    stats !== undefined &&
    Number.isFinite(stats.count) &&
    stats.count > 0 &&
    stats.mean !== null &&
    Number.isFinite(stats.mean)

  if (!hasUsableMean) {
    const reason =
      resolvedState === 'loading'
        ? 'loading'
        : resolvedState === 'unavailable'
          ? 'unavailable'
          : 'empty'
    return {
      kind: 'unavailable',
      reason,
      isSample,
      isCached: false,
      updatedAtMs,
    }
  }

  const count = Math.trunc(stats.count)
  const mean = stats.mean as number
  const isCached = resolvedState === 'unavailable'
  const isRefreshing = resolvedState === 'loading'

  if (count < EARLY_RESULTS_MIN_COUNT) {
    return {
      kind: 'early',
      count,
      mean,
      isSample,
      isCached,
      isRefreshing,
      updatedAtMs,
    }
  }

  const deviation = stats.standardDeviation
  if (deviation === null || !Number.isFinite(deviation) || deviation < 0) {
    return {
      kind: 'unavailable',
      reason: resolvedState === 'loading' ? 'loading' : 'unavailable',
      isSample,
      isCached,
      updatedAtMs,
    }
  }

  if (deviation === 0) {
    return {
      kind: 'zero-spread',
      count,
      mean,
      standardDeviation: 0,
      isSample,
      isCached,
      isRefreshing,
      updatedAtMs,
    }
  }

  return {
    kind: 'curve',
    count,
    mean,
    standardDeviation: deviation,
    isSample,
    isCached,
    isRefreshing,
    updatedAtMs,
  }
}

export function buildFittedCurveSamples(
  mean: number,
  deviation: number,
  sampleCount: number = CURVE_SAMPLE_COUNT,
): readonly CurveSample[] {
  if (
    !Number.isFinite(mean) ||
    !Number.isFinite(deviation) ||
    deviation <= 0 ||
    !Number.isFinite(sampleCount) ||
    sampleCount < 1
  ) {
    return []
  }

  const steps = Math.max(2, Math.trunc(sampleCount))
  const candidates: number[] = []

  for (let i = 0; i <= steps; i += 1) {
    candidates.push((i / steps) * MAX_TOTAL_SCORE)
  }

  if (mean >= 0 && mean <= MAX_TOTAL_SCORE) {
    candidates.push(mean)
  }

  for (const sigma of CURVE_SIGMA_OFFSETS) {
    const x = mean + sigma * deviation
    if (x > 0 && x < MAX_TOTAL_SCORE) {
      candidates.push(x)
    }
  }

  candidates.sort((a, b) => a - b)

  const uniqueXs: number[] = []
  for (const x of candidates) {
    const prev = uniqueXs[uniqueXs.length - 1]
    if (prev === undefined || Math.abs(x - prev) > 1e-9) {
      uniqueXs.push(x)
    } else if (x === mean) {
      uniqueXs[uniqueXs.length - 1] = mean
    }
  }

  return uniqueXs.map((x) => {
    if (x === mean) {
      return { x, y: 1 }
    }
    const z = (x - mean) / deviation
    return { x, y: Math.exp(-0.5 * z * z) }
  })
}

export function formatDifferenceLabel(
  score: number,
  mean: number,
  options?: { isSample?: boolean; isCached?: boolean },
): DifferenceLabel {
  const reference = options?.isSample
    ? 'the sample average'
    : options?.isCached
      ? 'the cached average'
      : 'today’s average'

  const rawDiff = score - mean
  if (!Number.isFinite(rawDiff) || Math.abs(rawDiff) < 1e-9) {
    return {
      direction: 'match',
      signed: '0',
      description: `Exact match with ${reference}`,
    }
  }

  const direction = rawDiff > 0 ? 'above' : 'below'
  const sign = rawDiff > 0 ? '+' : '−'
  const roundedAbs = Math.round(Math.abs(rawDiff))

  if (roundedAbs === 0) {
    return {
      direction,
      signed: `${sign}<1`,
      description: `Less than 1 point ${direction} ${reference}`,
    }
  }

  const formattedAbs = roundedAbs.toLocaleString('en-US')
  const unit = roundedAbs === 1 ? 'point' : 'points'
  return {
    direction,
    signed: `${sign}${formattedAbs}`,
    description: `${formattedAbs} ${unit} ${direction} ${reference}`,
  }
}

export function buildDistributionAriaLabel(
  score: number,
  model: DistributionModel,
  maxScore: number = MAX_TOTAL_SCORE,
): string {
  if (model.kind !== 'curve' && model.kind !== 'zero-spread') {
    return ''
  }

  const diff = formatDifferenceLabel(score, model.mean, {
    isSample: model.isSample,
    isCached: model.isCached,
  })
  const prefix = model.isSample ? 'sample ' : model.isCached ? 'cached ' : ''
  const updatedNote =
    model.isCached && model.updatedAtMs !== null
      ? ` Last updated ${formatStatsUpdatedTime(model.updatedAtMs)}.`
      : ''

  if (model.kind === 'zero-spread') {
    return (
      `Score marker for ${prefix}${format(model.count)} completed ${gameWord(model.count)}. ` +
      `All recorded scores are ${format(model.mean)} with zero spread. ` +
      `Your score is ${format(score)} out of ${format(maxScore)}. ` +
      `${diff.signed}, ${diff.description}.${updatedNote}`
    )
  }

  return (
    `Fitted normal curve for ${prefix}${format(model.count)} completed ${gameWord(model.count)}. ` +
    `Your score is ${format(score)} out of ${format(maxScore)}. ` +
    `Average ${format(model.mean)}, standard deviation ${format(model.standardDeviation)}. ` +
    `${diff.signed}, ${diff.description}.${updatedNote}`
  )
}

export function formatShareText(input: {
  totalScore: number
  maxScore: number
  results: readonly Pick<RoundResult, 'points'>[]
  day?: string | null
}): string {
  const cleanDay = input.day?.trim()
  const header = cleanDay
    ? `AggieGuessr · ${cleanDay} · ${format(input.totalScore)} / ${format(input.maxScore)} points`
    : `AggieGuessr · ${format(input.totalScore)} / ${format(input.maxScore)} points`
  const roundScores = input.results.map((r) => format(r.points)).join(' · ')
  return `${header}\n${roundScores}`
}
