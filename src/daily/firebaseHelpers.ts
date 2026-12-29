import {
  DEFAULT_DAILY_BOUNDS,
  type DailyAttemptStatus,
  type DailyBounds,
  type DailyDateKey,
  type DailyErrorCode,
  type DailyErrorDetails,
  type DailyStatsSummary,
  type GetDailyResponse,
  type SubmitRoundResponse,
} from '../../shared/daily'
import { saveStatsSnapshot, type StorageLike } from './cache'
import { isTransientError } from './operations'
import { DailyClientError } from './types'

const DAILY_ERROR_CODES: ReadonlySet<DailyErrorCode> = new Set([
  'unauthenticated',
  'app_check_failed',
  'invalid_argument',
  'challenge_missing',
  'stale_day',
  'stale_revision',
  'round_out_of_order',
  'attempt_expired',
  'attempt_completed',
  'rate_limited',
  'internal',
])

function isDailyErrorCode(value: unknown): value is DailyErrorCode {
  return typeof value === 'string' && DAILY_ERROR_CODES.has(value as DailyErrorCode)
}

/**
 * Maps a Firebase callable/SDK error into a typed `DailyClientError`.
 * Permission-denied and App Check failed-precondition errors map to
 * non-retryable `app_check_failed`.
 */
export function mapFirebaseError(error: unknown): DailyClientError {
  if (error instanceof DailyClientError) return error
  const raw = error as {
    code?: unknown
    message?: unknown
    details?: unknown
  } | null
  const detailsObj =
    raw && typeof raw.details === 'object' && raw.details !== null
      ? (raw.details as Partial<DailyErrorDetails>)
      : undefined
  if (detailsObj && isDailyErrorCode(detailsObj.code)) {
    const details: DailyErrorDetails = {
      code: detailsObj.code,
      message:
        typeof detailsObj.message === 'string'
          ? detailsObj.message
          : typeof raw?.message === 'string'
            ? raw.message
            : 'Daily challenge request failed.',
      ...(typeof detailsObj.serverTimeMs === 'number'
        ? { serverTimeMs: detailsObj.serverTimeMs }
        : {}),
      ...(typeof detailsObj.day === 'string' ? { day: detailsObj.day } : {}),
      ...(typeof detailsObj.resetAtMs === 'number'
        ? { resetAtMs: detailsObj.resetAtMs }
        : {}),
      ...(typeof detailsObj.retryable === 'boolean'
        ? { retryable: detailsObj.retryable }
        : {}),
    }
    return new DailyClientError(details.code, details.message, {
      retryable:
        details.retryable ??
        (details.code === 'internal' || details.code === 'rate_limited'),
      details,
      cause: error,
    })
  }

  const fbCode = typeof raw?.code === 'string' ? raw.code : ''
  const message =
    typeof raw?.message === 'string' && raw.message.length > 0
      ? raw.message
      : 'Unable to reach the daily challenge service.'

  if (fbCode === 'functions/unauthenticated' || fbCode === 'unauthenticated') {
    return new DailyClientError('unauthenticated', message, {
      retryable: false,
      cause: error,
    })
  }
  if (
    fbCode === 'functions/permission-denied' ||
    fbCode === 'permission-denied' ||
    (fbCode === 'functions/failed-precondition' && /app check/i.test(message))
  ) {
    return new DailyClientError('app_check_failed', message, {
      retryable: false,
      cause: error,
    })
  }
  if (fbCode === 'functions/resource-exhausted') {
    return new DailyClientError('rate_limited', message, {
      retryable: true,
      cause: error,
    })
  }
  if (fbCode === 'functions/invalid-argument') {
    return new DailyClientError('invalid_argument', message, {
      retryable: false,
      cause: error,
    })
  }
  return new DailyClientError('internal', message, {
    retryable: isTransientError(error) || fbCode === '',
    cause: error,
  })
}

/**
 * Persists an aggregate stats snapshot ONLY when `stats` is non-null so a
 * missing/unavailable response never overwrites a previously cached snapshot.
 */
export function cacheStatsIfPresent(
  storage: StorageLike | null,
  input: {
    readonly projectId: string
    readonly day: DailyDateKey
    readonly revision: string
    readonly stats: DailyStatsSummary | null
    readonly fetchedAtMs: number
    readonly resetAtMs: number
  },
): boolean {
  if (input.stats === null) {
    return false
  }
  saveStatsSnapshot(storage, input)
  return true
}

export interface KnownDailyMetadata {
  readonly bounds: DailyBounds | null
  readonly scoringVersion: number | null
}

/**
 * Resolves the best-known `bounds` and `scoringVersion` when persisting or
 * hydrating a completed `SubmitRoundResponse` (which omits those fields).
 */
export function resolveCompletedMetadata(
  response: GetDailyResponse | SubmitRoundResponse,
  known: KnownDailyMetadata,
  fallback?: KnownDailyMetadata | null,
): { readonly bounds: DailyBounds; readonly scoringVersion: number } {
  const bounds =
    'bounds' in response
      ? response.bounds
      : known.bounds ?? fallback?.bounds ?? DEFAULT_DAILY_BOUNDS
  const scoringVersion =
    'scoringVersion' in response
      ? response.scoringVersion
      : known.scoringVersion ?? fallback?.scoringVersion ?? 1
  return { bounds, scoringVersion }
}

export interface RoundSyncSnapshot {
  readonly day: DailyDateKey
  readonly revision: string
  readonly status: DailyAttemptStatus
  readonly currentIndex: number
}

/**
 * Determines whether an incoming reconciled daily snapshot invalidates the
 * currently displayed round UI (cross-tab progress, completion, expiry, or
 * Pacific midnight rollover).
 */
export function shouldResetActiveRoundOnSync(
  previous: RoundSyncSnapshot | null,
  next: RoundSyncSnapshot,
): boolean {
  if (!previous) return false
  if (next.day !== previous.day) return true
  if (next.revision !== previous.revision) return true
  if (next.currentIndex !== previous.currentIndex) return true
  if (
    next.status !== previous.status &&
    (next.status === 'completed' || next.status === 'expired')
  ) {
    return true
  }
  return false
}

/**
 * Guard predicate for launching `beginRound` from the readiness effect.
 * Prevents duplicate starts, StrictMode stale-lock hangs, and concurrent
 * execution while a persisted `pendingOp` submission retry is in flight.
 */
export function canStartBeginRound(input: {
  readonly phase: string
  readonly roundToken: number
  readonly mapReadyToken: number | null
  readonly sceneReadyToken: number | null
  readonly lockKey: string
  readonly activeLockKey: string | null
  readonly submitInFlight: boolean
  readonly pendingSubmitActive: boolean
}): boolean {
  if (input.phase !== 'loading') return false
  if (input.roundToken === 0) return false
  if (input.mapReadyToken !== input.roundToken) return false
  if (input.sceneReadyToken !== input.roundToken) return false
  if (input.submitInFlight || input.pendingSubmitActive) return false
  if (input.activeLockKey === input.lockKey) return false
  return true
}
