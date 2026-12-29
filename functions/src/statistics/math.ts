import {
  MAX_TOTAL_SCORE,
  computeDailyStatsSummary,
  type DailyStatsRaw,
  type DailyStatsSummary,
} from '../../../shared/daily.ts'

export const DEFAULT_NORMAL_CURVE_SAMPLES = 101

export interface PersonalDelta {
  readonly difference: number
  readonly zScore: number | null
}

export interface NormalCurvePoint {
  readonly x: number
  readonly y: number
}

function assertFiniteTimestamp(nowMs: number): number {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new RangeError(`Expected finite timestamp ms, received ${String(nowMs)}`)
  }
  return nowMs
}

function assertValidStatsRaw(raw: DailyStatsRaw): void {
  if (
    typeof raw.count !== 'number' ||
    !Number.isFinite(raw.count) ||
    !Number.isInteger(raw.count) ||
    raw.count < 0
  ) {
    throw new RangeError(`Expected non-negative integer count, received ${String(raw.count)}`)
  }
  if (typeof raw.sum !== 'number' || !Number.isFinite(raw.sum) || raw.sum < 0) {
    throw new RangeError(`Expected finite non-negative sum, received ${String(raw.sum)}`)
  }
  if (
    typeof raw.sumSquares !== 'number' ||
    !Number.isFinite(raw.sumSquares) ||
    raw.sumSquares < 0
  ) {
    throw new RangeError(
      `Expected finite non-negative sumSquares, received ${String(raw.sumSquares)}`,
    )
  }
}

/** Creates an empty aggregate counter record (N=0, S=0, Q=0). */
export function createEmptyStatsRaw(nowMs: number): DailyStatsRaw {
  return {
    count: 0,
    sum: 0,
    sumSquares: 0,
    updatedAtMs: assertFiniteTimestamp(nowMs),
  }
}

/** Validates that a total daily score is a finite integer in `0..5000`. */
export function assertValidTotalScore(score: number): number {
  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    !Number.isInteger(score) ||
    score < 0 ||
    score > MAX_TOTAL_SCORE
  ) {
    throw new RangeError(
      `Expected integer total score between 0 and ${MAX_TOTAL_SCORE}, received ${String(score)}`,
    )
  }
  return score === 0 ? 0 : score
}

/**
 * Purely folds one completed total score `x` into `(N, S, Q)`:
 * `count += 1`, `sum += x`, `sumSquares += x * x`.
 */
export function addScoreToStats(
  raw: DailyStatsRaw,
  score: number,
  nowMs: number,
): DailyStatsRaw {
  assertValidStatsRaw(raw)
  const validScore = assertValidTotalScore(score)
  const updatedAtMs = assertFiniteTimestamp(nowMs)
  return {
    count: raw.count + 1,
    sum: raw.sum + validScore,
    sumSquares: raw.sumSquares + validScore * validScore,
    updatedAtMs,
  }
}

/** Computes full-precision moments (mean, population std. dev.) from raw counters. */
export function toStatsSummary(raw: DailyStatsRaw): DailyStatsSummary {
  return computeDailyStatsSummary(raw)
}

/**
 * Computes full-precision signed difference (`score - mean`) and optional z-score.
 * Returns `null` when the summary has no completions or no finite mean.
 * Returns `zScore: null` when standard deviation is zero or unavailable.
 */
export function computePersonalDelta(
  score: number,
  summary: DailyStatsSummary,
): PersonalDelta | null {
  const validScore = assertValidTotalScore(score)
  if (summary.count <= 0 || summary.mean === null || !Number.isFinite(summary.mean)) {
    return null
  }
  const difference = validScore - summary.mean
  const hasPositiveDeviation =
    summary.standardDeviation !== null &&
    Number.isFinite(summary.standardDeviation) &&
    summary.standardDeviation > 0
  const zScore = hasPositiveDeviation
    ? difference / summary.standardDeviation
    : null
  return { difference, zScore }
}

/**
 * Samples a fitted normal curve on `0..5000` using relative height
 * `exp(-0.5 * ((x - mean) / deviation)^2)`.
 *
 * Explicitly includes `mean` (when within `0..5000`) in the sorted sample points
 * so narrow curves never clip their peak height (`y === 1`).
 * Returns an empty array when `deviation <= 0` or any parameter is not finite.
 */
export function buildNormalCurvePoints(
  mean: number,
  deviation: number,
  sampleCount: number = DEFAULT_NORMAL_CURVE_SAMPLES,
): readonly NormalCurvePoint[] {
  if (!Number.isFinite(mean) || !Number.isFinite(deviation) || deviation <= 0) {
    return []
  }
  if (!Number.isFinite(sampleCount) || sampleCount < 1) {
    return []
  }

  const steps = Math.max(2, Math.trunc(sampleCount))
  const xs: number[] = []
  for (let i = 0; i < steps; i += 1) {
    xs.push((i / (steps - 1)) * MAX_TOTAL_SCORE)
  }
  if (mean >= 0 && mean <= MAX_TOTAL_SCORE) {
    xs.push(mean)
  }

  xs.sort((a, b) => a - b)

  const uniqueXs: number[] = []
  for (const x of xs) {
    if (uniqueXs.length === 0 || uniqueXs[uniqueXs.length - 1] !== x) {
      uniqueXs.push(x)
    }
  }

  return uniqueXs.map((x) => {
    const z = (x - mean) / deviation
    return {
      x,
      y: Math.exp(-0.5 * z * z),
    }
  })
}

/** Recomputes aggregate statistics directly from a full list of total scores. */
export function recomputeStatsFromScores(
  scores: readonly number[],
  nowMs: number,
): DailyStatsSummary {
  let acc = createEmptyStatsRaw(nowMs)
  for (const score of scores) {
    acc = addScoreToStats(acc, score, nowMs)
  }
  return toStatsSummary(acc)
}
