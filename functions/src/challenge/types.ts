import type {
  DailyBounds,
  DailyDateKey,
  DailyPoint,
  DailySafeAsset,
  DailySafeRound,
} from '../../../shared/daily.ts'

export const CHALLENGE_COLLECTION = 'days'
export const DEFAULT_MIN_RUNWAY_DAYS = 7

/**
 * Private server-side round record stored inside `days/{YYYY-MM-DD}`.
 * Never send `startPoint`, `label`, or `revealNote` to clients before a guess
 * is submitted and accepted.
 */
export interface StoredRoundRecord {
  readonly roundId: string
  readonly kind: 'photo' | 'walk'
  readonly label: string
  readonly revealNote?: string
  readonly startPoint: DailyPoint
  readonly safeRound: DailySafeRound
}

/**
 * Immutable daily challenge document stored at `days/{YYYY-MM-DD}`.
 */
export interface StoredDailyChallenge {
  readonly day: DailyDateKey
  readonly revision: string
  readonly scoringVersion: number
  readonly bounds: DailyBounds
  readonly roundIds: readonly string[]
  readonly rounds: readonly StoredRoundRecord[]
  readonly assets: Readonly<Record<string, DailySafeAsset>>
  readonly createdAtMs: number
  readonly publishedBy: string
}

export interface LoadDailyChallengeOptions {
  readonly nowMs?: number
  readonly projectId?: string
}

export interface ChallengeCacheStats {
  readonly entries: number
  readonly inflight: number
}

export interface PublishingRunwayResult {
  readonly remainingDays: number
  readonly lowRunway: boolean
  readonly missingDays: readonly DailyDateKey[]
}
