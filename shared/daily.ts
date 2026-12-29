/**
 * Shared daily-challenge contract imported by both the web client (`src/`)
 * and Firebase Cloud Functions (`functions/src/`).
 *
 * Keep this module dependency-free (no Node, DOM, Vite, or Firebase imports).
 */

export const DAILY_ROUND_COUNT = 5
export const DAILY_ROUND_DURATION_SECONDS = 120
export const DAILY_ROUND_DURATION_MS = DAILY_ROUND_DURATION_SECONDS * 1000
export const TIMEOUT_GRACE_MS = 5_000
export const WARNING_RESET_THRESHOLD_MS = 10 * 60_000
export const STATS_CACHE_TTL_MS = 5 * 60_000
export const PACIFIC_TIME_ZONE = 'America/Los_Angeles'
export const DAILY_SCORING_VERSION = 1
export const EARLY_RESULTS_MIN_COUNT = 10
export const FULL_SCORE_RADIUS_METERS = 20
export const MAX_ROUND_POINTS = 1000
export const MAX_TOTAL_SCORE = DAILY_ROUND_COUNT * MAX_ROUND_POINTS
export const ATTEMPT_RETENTION_DAYS = 7

/** Calendar day key formatted as `YYYY-MM-DD` in America/Los_Angeles. */
export type DailyDateKey = string

export interface DailyPoint {
  readonly lat: number
  readonly lng: number
}

export interface DailyBounds {
  readonly south: number
  readonly west: number
  readonly north: number
  readonly east: number
}

export const DEFAULT_DAILY_BOUNDS: DailyBounds = {
  south: 38.526,
  west: -121.772,
  north: 38.548,
  east: -121.734,
}

export interface DailyCredit {
  readonly sourceUrl: string
  readonly creator: string
  readonly license: string
  readonly licenseUrl?: string
  readonly edits: string
  readonly verifiedAt: string
}

/**
 * Guessing-phase credit metadata. Intentionally omits `sourceUrl` because
 * Wikimedia/source filenames often contain the answer (building/landmark name).
 */
export interface DailySafeCredit {
  readonly sourceUrl?: string
  readonly creator: string
  readonly license: string
  readonly licenseUrl?: string
  readonly edits: string
  readonly verifiedAt: string
}

export type DailyAssetKind = 'photo' | 'sphere' | 'cover'

export interface DailySafeAsset {
  readonly id: string
  readonly url: string
  readonly kind: DailyAssetKind
  readonly width: number
  readonly height: number
  readonly alt: string
  readonly credit: DailySafeCredit
}

export interface DailySafeWalkNodeLink {
  readonly targetNodeId: string
  readonly yaw: number
  readonly pitch: number
  readonly arrivalYaw: number
  readonly label: string
}

/** Public walk node descriptor: intentionally omits camera coordinates. */
export interface DailySafeWalkNode {
  readonly id: string
  readonly sphereAssetId: string
  readonly links: readonly DailySafeWalkNodeLink[]
}

export interface DailySafePhotoRound {
  readonly kind: 'photo'
  readonly id: string
  readonly assetId: string
}

export interface DailySafeWalkRound {
  readonly kind: 'walk'
  readonly id: string
  readonly startNodeId: string
  readonly initialYaw: number
  readonly initialPitch: number
  readonly fallbackAssetId: string
  readonly nodes: readonly DailySafeWalkNode[]
}

/** Answer-free round descriptor safe to return before a guess is submitted. */
export type DailySafeRound = DailySafePhotoRound | DailySafeWalkRound

export interface DailySafeMedia {
  readonly roundId: string
  readonly roundNumber: number
  readonly round: DailySafeRound
  readonly assets: Readonly<Record<string, DailySafeAsset>>
}

export type DailySubmissionReason =
  | 'manual'
  | 'timeout_with_pin'
  | 'timeout_no_pin'

export interface DailyRoundResult {
  readonly roundId: string
  readonly roundNumber: number
  readonly label: string
  readonly kind: 'photo' | 'walk'
  readonly startPoint: DailyPoint
  readonly guessPoint: DailyPoint | null
  readonly distanceMeters: number | null
  readonly points: number
  readonly reason: DailySubmissionReason
  readonly revealNote?: string
  readonly media?: DailySafeMedia
}

export type DailyAttemptStatus =
  | 'not_started'
  | 'in_progress'
  | 'completed'
  | 'expired'

export interface DailyStatsRaw {
  readonly count: number
  readonly sum: number
  readonly sumSquares: number
  readonly updatedAtMs: number
}

export interface DailyStatsSummary {
  readonly count: number
  readonly sum: number
  readonly sumSquares: number
  readonly mean: number | null
  readonly standardDeviation: number | null
  readonly updatedAtMs: number
}

export type DailyErrorCode =
  | 'unauthenticated'
  | 'app_check_failed'
  | 'invalid_argument'
  | 'challenge_missing'
  | 'stale_day'
  | 'stale_revision'
  | 'round_out_of_order'
  | 'attempt_expired'
  | 'attempt_completed'
  | 'rate_limited'
  | 'internal'

export interface DailyErrorDetails {
  readonly code: DailyErrorCode
  readonly message: string
  readonly serverTimeMs?: number
  readonly day?: DailyDateKey
  readonly resetAtMs?: number
  readonly retryable?: boolean
}

export interface GetDailyRequest {
  readonly day?: DailyDateKey
}

export interface GetDailyResponse {
  readonly serverTimeMs: number
  readonly day: DailyDateKey
  readonly resetAtMs: number
  readonly revision: string
  readonly scoringVersion: number
  readonly bounds: DailyBounds
  readonly totalRounds: number
  readonly status: DailyAttemptStatus
  readonly currentIndex: number
  readonly currentDeadlineMs: number | null
  readonly currentMedia: DailySafeMedia | null
  readonly results: readonly DailyRoundResult[]
  readonly totalScore: number
  readonly stats: DailyStatsSummary | null
}

export interface BeginRoundRequest {
  readonly day: DailyDateKey
  readonly revision: string
  readonly index: number
}

export interface BeginRoundResponse {
  readonly serverTimeMs: number
  readonly day: DailyDateKey
  readonly resetAtMs: number
  readonly revision: string
  readonly status: DailyAttemptStatus
  readonly index: number
  readonly deadlineMs: number | null
  readonly media: DailySafeMedia | null
  readonly results: readonly DailyRoundResult[]
  readonly totalScore: number
  readonly stats: DailyStatsSummary | null
}

export interface SubmitRoundRequest {
  readonly day: DailyDateKey
  readonly revision: string
  readonly index: number
  readonly operationId: string
  readonly pin: DailyPoint | null
}

export interface SubmitRoundResponse {
  readonly serverTimeMs: number
  readonly day: DailyDateKey
  readonly resetAtMs: number
  readonly revision: string
  readonly status: DailyAttemptStatus
  readonly acceptedOperationId: string
  readonly idempotentReplay: boolean
  readonly conflict: boolean
  readonly result: DailyRoundResult | null
  readonly results: readonly DailyRoundResult[]
  readonly nextIndex: number
  readonly nextMedia: DailySafeMedia | null
  readonly totalScore: number
  readonly stats: DailyStatsSummary | null
}

export interface DailyDateParts {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

const pacificPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** Extracts calendar and wall-clock components in America/Los_Angeles. */
export function getPacificDateParts(instantMs: number): DailyDateParts {
  if (!Number.isFinite(instantMs)) {
    throw new RangeError(`Expected finite instantMs, received ${String(instantMs)}`)
  }
  const parts = pacificPartsFormatter.formatToParts(new Date(instantMs))
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)
    return found ? Number(found.value) : 0
  }
  const hour = get('hour')
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    // Guard older ICU engines that may emit 24 at midnight.
    hour: hour === 24 ? 0 : hour,
    minute: get('minute'),
    second: get('second'),
  }
}

export function formatDateKey(year: number, month: number, day: number): DailyDateKey {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function isValidDateKey(value: string): value is DailyDateKey {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const check = new Date(Date.UTC(y, m - 1, d))
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  )
}

/** Returns the `YYYY-MM-DD` challenge key for `instantMs` in America/Los_Angeles. */
export function getPacificDateKey(instantMs: number): DailyDateKey {
  const { year, month, day } = getPacificDateParts(instantMs)
  return formatDateKey(year, month, day)
}

function getTimeZoneOffsetMs(instantMs: number): number {
  const p = getPacificDateParts(instantMs)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  const roundedInstant = Math.floor(instantMs / 1000) * 1000
  return asUtc - roundedInstant
}

/**
 * Returns the UTC epoch ms of 00:00:00.000 America/Los_Angeles for the given
 * local calendar date (handles PST/PDT transitions).
 */
export function getPacificMidnightMs(year: number, month: number, day: number): number {
  const naiveUtc = Date.UTC(year, month - 1, day, 0, 0, 0, 0)
  let candidate = naiveUtc - getTimeZoneOffsetMs(naiveUtc)
  // Re-apply offset at the candidate instant in case DST changed across the guess.
  candidate = naiveUtc - getTimeZoneOffsetMs(candidate)
  const verify = getPacificDateParts(candidate)
  if (
    verify.year !== year ||
    verify.month !== month ||
    verify.day !== day ||
    verify.hour !== 0 ||
    verify.minute !== 0
  ) {
    // Fallback refinement in 30-minute steps around the boundary.
    const targetKey = formatDateKey(year, month, day)
    let lo = naiveUtc + 6 * 3_600_000 // UTC-6 earliest possible
    let hi = naiveUtc + 10 * 3_600_000 // UTC-10 latest possible
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (getPacificDateKey(mid) >= targetKey) hi = mid
      else lo = mid
    }
    return hi
  }
  return candidate
}

/**
 * Returns the UTC epoch ms of the next Pacific midnight strictly after `instantMs`.
 */
export function getNextPacificMidnightMs(instantMs: number): number {
  const { year, month, day } = getPacificDateParts(instantMs)
  const nextUtcDate = new Date(Date.UTC(year, month - 1, day + 1))
  return getPacificMidnightMs(
    nextUtcDate.getUTCFullYear(),
    nextUtcDate.getUTCMonth() + 1,
    nextUtcDate.getUTCDate(),
  )
}

export function isDailyPointFinite(point: DailyPoint): boolean {
  return (
    typeof point === 'object' &&
    point !== null &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  )
}

export function isDailyPointInBounds(point: DailyPoint, bounds: DailyBounds): boolean {
  return (
    isDailyPointFinite(point) &&
    point.lat >= bounds.south &&
    point.lat <= bounds.north &&
    point.lng >= bounds.west &&
    point.lng <= bounds.east
  )
}

export function isValidOperationId(value: string): boolean {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(value)
}

/** Computes exact moments (full precision) from aggregate counters N, S, Q. */
export function computeDailyStatsSummary(raw: DailyStatsRaw): DailyStatsSummary {
  const count = Math.max(0, Math.trunc(raw.count))
  if (count === 0) {
    return {
      count: 0,
      sum: 0,
      sumSquares: 0,
      mean: null,
      standardDeviation: null,
      updatedAtMs: raw.updatedAtMs,
    }
  }
  const mean = raw.sum / count
  const variance = Math.max(0, raw.sumSquares / count - mean * mean)
  const standardDeviation = Math.sqrt(variance)
  return {
    count,
    sum: raw.sum,
    sumSquares: raw.sumSquares,
    mean,
    standardDeviation,
    updatedAtMs: raw.updatedAtMs,
  }
}

export function formatPacificResetLabel(resetAtMs: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(resetAtMs))
}
