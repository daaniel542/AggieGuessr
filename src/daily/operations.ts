import { isValidOperationId } from '../../shared/daily'
import { DailyClientError } from './types'

let fallbackOpCounter = 0

/**
 * Generates an operation identifier matching the server's `isValidOperationId`
 * contract (`^[A-Za-z0-9._:-]{8,128}$`).
 */
export function createOperationId(prefix = 'op'): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 16) || 'op'
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    const id = `${safePrefix}_${crypto.randomUUID()}`
    if (isValidOperationId(id)) return id
  }
  fallbackOpCounter += 1
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 12)
  return `${safePrefix}_${ts}_${fallbackOpCounter.toString(36)}_${rand}`
}

const TRANSIENT_FIREBASE_CODES = new Set([
  'unavailable',
  'deadline-exceeded',
  'internal',
  'resource-exhausted',
  'aborted',
  'unknown',
  'functions/unavailable',
  'functions/deadline-exceeded',
  'functions/internal',
  'functions/resource-exhausted',
  'functions/aborted',
  'functions/unknown',
])

export function isTransientError(error: unknown): boolean {
  if (error instanceof DailyClientError) {
    return error.retryable
  }
  if (typeof error === 'object' && error !== null) {
    const maybeCode = (error as { code?: unknown }).code
    if (typeof maybeCode === 'string' && TRANSIENT_FIREBASE_CODES.has(maybeCode)) {
      return true
    }
    const maybeName = (error as { name?: unknown }).name
    if (maybeName === 'TypeError' || maybeName === 'NetworkError') {
      return true
    }
  }
  return false
}

export interface RetryOptions {
  readonly maxAttempts?: number
  readonly baseDelayMs?: number
  readonly maxDelayMs?: number
  readonly jitterRatio?: number
  readonly shouldRetry?: (error: unknown, attempt: number) => boolean
  readonly sleep?: (delayMs: number) => Promise<void>
  readonly random?: () => number
  readonly onRetry?: (error: unknown, attempt: number, delayMs: number) => void
  readonly signal?: AbortSignal
}

function defaultSleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs)
  })
}

export function computeBackoffDelayMs(
  attempt: number,
  options: {
    readonly baseDelayMs: number
    readonly maxDelayMs: number
    readonly jitterRatio: number
    readonly random: () => number
  },
): number {
  const exponent = Math.max(0, attempt - 1)
  const raw = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** exponent)
  if (options.jitterRatio <= 0) return Math.round(raw)
  const spread = raw * options.jitterRatio
  const jitter = (options.random() * 2 - 1) * spread
  return Math.max(0, Math.min(options.maxDelayMs, Math.round(raw + jitter)))
}

/**
 * Retries `operation` with capped exponential backoff on transient failures.
 * The caller should capture a fixed `operationId` and payload outside
 * `operation` so every retry sends the exact same idempotent request.
 */
export async function retryWithBackoff<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4)
  const baseDelayMs = options.baseDelayMs ?? 350
  const maxDelayMs = options.maxDelayMs ?? 4_000
  const jitterRatio = options.jitterRatio ?? 0.2
  const shouldRetry = options.shouldRetry ?? ((err) => isTransientError(err))
  const sleep = options.sleep ?? defaultSleep
  const random = options.random ?? Math.random

  let lastError: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Operation aborted', 'AbortError')
    }
    try {
      return await operation(attempt)
    } catch (error) {
      lastError = error
      if (attempt >= maxAttempts || !shouldRetry(error, attempt)) {
        throw error
      }
      const delayMs = computeBackoffDelayMs(attempt, {
        baseDelayMs,
        maxDelayMs,
        jitterRatio,
        random,
      })
      options.onRetry?.(error, attempt, delayMs)
      await sleep(delayMs)
    }
  }
  throw lastError
}

export interface SingleFlight {
  run<T>(key: string, factory: () => Promise<T>): Promise<T>
  has(key: string): boolean
  inFlightCount(): number
}

/**
 * Collapses concurrent async requests sharing a key into a single in-flight
 * promise. Entries are cleared immediately on settle so failures and expired
 * reads are never stuck in memory.
 */
export function createSingleFlight(): SingleFlight {
  const inflight = new Map<string, Promise<unknown>>()

  return {
    run<T>(key: string, factory: () => Promise<T>): Promise<T> {
      const existing = inflight.get(key)
      if (existing) {
        return existing as Promise<T>
      }
      const promise = Promise.resolve()
        .then(factory)
        .finally(() => {
          inflight.delete(key)
        })
      inflight.set(key, promise)
      return promise
    },
    has(key: string): boolean {
      return inflight.has(key)
    },
    inFlightCount(): number {
      return inflight.size
    },
  }
}
