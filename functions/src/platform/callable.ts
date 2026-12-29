import { HttpsError } from 'firebase-functions/v2/https'
import type {
  CallableOptions,
  CallableRequest,
  FunctionsErrorCode,
} from 'firebase-functions/v2/https'
import type { DailyErrorCode, DailyErrorDetails } from '../../../shared/daily.ts'

function isLocalEmulatorRuntime(): boolean {
  // The Functions emulator also populates K_SERVICE for v2 triggers.
  return process.env.FUNCTIONS_EMULATOR === 'true' &&
    process.env.GCLOUD_PROJECT === 'demo-aggieguessr'
}

const isLocalEmulator = isLocalEmulatorRuntime()

export const DAILY_CALLABLE_OPTIONS: CallableOptions = {
  region: 'us-west1',
  maxInstances: 5,
  concurrency: 80,
  timeoutSeconds: 15,
  memory: '512MiB',
  enforceAppCheck: !isLocalEmulator,
  cors: isLocalEmulator
    ? true
    : ['https://aggieguessr.web.app', 'https://aggieguessr.firebaseapp.com'],
}

const DAILY_ERROR_TO_HTTPS_CODE: Readonly<Record<DailyErrorCode, FunctionsErrorCode>> = {
  unauthenticated: 'unauthenticated',
  app_check_failed: 'permission-denied',
  invalid_argument: 'invalid-argument',
  challenge_missing: 'not-found',
  stale_day: 'failed-precondition',
  stale_revision: 'failed-precondition',
  round_out_of_order: 'failed-precondition',
  attempt_expired: 'failed-precondition',
  attempt_completed: 'failed-precondition',
  rate_limited: 'resource-exhausted',
  internal: 'internal',
}

export class DailyDomainError extends Error {
  readonly code: DailyErrorCode
  readonly details: DailyErrorDetails

  constructor(
    code: DailyErrorCode,
    message: string,
    details?: Partial<DailyErrorDetails>,
  ) {
    super(message)
    this.name = 'DailyDomainError'
    this.code = code
    this.details = {
      ...details,
      code,
      message,
    }
  }
}

/** Converts domain or unexpected errors into a structured callable HttpsError. */
export function toHttpsError(error: unknown): HttpsError {
  if (error instanceof HttpsError) {
    return error
  }
  if (error instanceof DailyDomainError) {
    return new HttpsError(
      DAILY_ERROR_TO_HTTPS_CODE[error.code],
      error.message,
      error.details,
    )
  }
  const message = 'An unexpected server error occurred.'
  const details: DailyErrorDetails = {
    code: 'internal',
    message,
    retryable: true,
  }
  return new HttpsError('internal', message, details)
}

/** Verifies that the callable request carries an authenticated Firebase UID. */
export function assertAuthenticated(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw new DailyDomainError(
      'unauthenticated',
      'Authentication is required to access the daily challenge.',
      { retryable: false },
    )
  }
  return uid
}

/**
 * Enforces a verified App Check token unless running in the local Functions emulator.
 */
export function assertAppCheck(request: CallableRequest<unknown>): void {
  if (isLocalEmulatorRuntime()) {
    return
  }
  const appId = request.app?.appId
  if (typeof appId !== 'string' || appId.trim().length === 0) {
    throw new DailyDomainError(
      'app_check_failed',
      'A valid App Check token is required.',
      { retryable: false },
    )
  }
}

export interface RateLimitOptions {
  readonly maxRequests?: number
  readonly windowMs?: number
  readonly nowMs?: number
}

interface RateLimitBucket {
  timestamps: number[]
  windowMs: number
}

const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 60
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000
const MAX_RATE_LIMIT_BUCKETS = 5_000
const RATE_LIMIT_SWEEP_INTERVAL = 250

const rateLimitBuckets = new Map<string, RateLimitBucket>()
let callsSinceLastSweep = 0

function pruneStaleBuckets(nowMs: number): void {
  for (const [key, bucket] of rateLimitBuckets) {
    const newest = bucket.timestamps[bucket.timestamps.length - 1]
    if (newest === undefined || nowMs - newest >= bucket.windowMs) {
      rateLimitBuckets.delete(key)
    }
  }
  // Enforce a hard ceiling using insertion (LRU) order if many distinct keys stay hot.
  while (rateLimitBuckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const oldestKey = rateLimitBuckets.keys().next().value
    if (oldestKey === undefined) break
    rateLimitBuckets.delete(oldestKey)
  }
}

/**
 * Lightweight per-instance sliding-window rate limiter with stale bucket eviction.
 */
export function assertRateLimit(key: string, options: RateLimitOptions = {}): void {
  const maxRequests = options.maxRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS
  const windowMs = options.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS
  const nowMs = options.nowMs ?? Date.now()

  if (!Number.isInteger(maxRequests) || maxRequests < 1) {
    throw new RangeError(`Expected positive integer maxRequests, received ${String(maxRequests)}`)
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError(`Expected positive finite windowMs, received ${String(windowMs)}`)
  }
  if (!Number.isFinite(nowMs)) {
    throw new RangeError(`Expected finite nowMs, received ${String(nowMs)}`)
  }

  callsSinceLastSweep += 1
  if (
    callsSinceLastSweep >= RATE_LIMIT_SWEEP_INTERVAL ||
    rateLimitBuckets.size >= MAX_RATE_LIMIT_BUCKETS
  ) {
    callsSinceLastSweep = 0
    pruneStaleBuckets(nowMs)
  }

  const cutoff = nowMs - windowMs
  const existing = rateLimitBuckets.get(key)
  const timestamps = existing
    ? existing.timestamps.filter((timestamp) => timestamp > cutoff)
    : []

  if (timestamps.length >= maxRequests) {
    // Keep the pruned bucket so stale entries are dropped even on rejection.
    rateLimitBuckets.delete(key)
    rateLimitBuckets.set(key, { timestamps, windowMs })
    throw new DailyDomainError(
      'rate_limited',
      'Too many requests. Please wait a moment and try again.',
      { retryable: true },
    )
  }

  timestamps.push(nowMs)
  rateLimitBuckets.delete(key)
  rateLimitBuckets.set(key, { timestamps, windowMs })
}

/** Clears in-memory rate-limit state for unit tests. */
export function clearRateLimitsForTests(): void {
  rateLimitBuckets.clear()
  callsSinceLastSweep = 0
}
