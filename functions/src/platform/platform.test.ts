import { HttpsError } from 'firebase-functions/v2/https'
import type { CallableRequest, FunctionsErrorCode } from 'firebase-functions/v2/https'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_DAILY_BOUNDS } from '../../../shared/daily.ts'
import type { DailyErrorCode } from '../../../shared/daily.ts'
import {
  DAILY_CALLABLE_OPTIONS,
  DailyDomainError,
  assertAppCheck,
  assertAuthenticated,
  assertRateLimit,
  assertValidPin,
  clearRateLimitsForTests,
  getProjectId,
  getServerNowMs,
  toHttpsError,
  validateBeginRoundRequest,
  validateGetDailyRequest,
  validateSubmitRoundRequest,
  validateSubmitRoundRequestShape,
} from './index.ts'

function makeRequest(overrides: Partial<CallableRequest<unknown>> = {}): CallableRequest<unknown> {
  return {
    data: {},
    acceptsStreaming: false,
    rawRequest: {} as CallableRequest<unknown>['rawRequest'],
    ...overrides,
  }
}

describe('platform/firebase', () => {
  const originalEnv = { ...process.env }

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('returns epoch milliseconds from getServerNowMs', () => {
    const before = Date.now()
    const now = getServerNowMs()
    const after = Date.now()
    expect(Number.isInteger(now)).toBe(true)
    expect(now).toBeGreaterThanOrEqual(before)
    expect(now).toBeLessThanOrEqual(after)
  })

  it('resolves projectId from environment variables before fallback', () => {
    delete process.env.GCLOUD_PROJECT
    delete process.env.GOOGLE_CLOUD_PROJECT
    delete process.env.FIREBASE_PROJECT_ID
    delete process.env.FIREBASE_CONFIG
    expect(getProjectId()).toBe('demo-aggieguessr')

    process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'from-config' })
    expect(getProjectId()).toBe('from-config')

    process.env.FIREBASE_PROJECT_ID = 'from-firebase-env'
    expect(getProjectId()).toBe('from-firebase-env')

    process.env.GOOGLE_CLOUD_PROJECT = 'from-google-env'
    expect(getProjectId()).toBe('from-google-env')

    process.env.GCLOUD_PROJECT = 'from-gcloud-env'
    expect(getProjectId()).toBe('from-gcloud-env')
  })

  it('ignores malformed FIREBASE_CONFIG JSON', () => {
    delete process.env.GCLOUD_PROJECT
    delete process.env.GOOGLE_CLOUD_PROJECT
    delete process.env.FIREBASE_PROJECT_ID
    process.env.FIREBASE_CONFIG = '{not-json'
    expect(getProjectId()).toBe('demo-aggieguessr')
  })
})

describe('platform/callable', () => {
  const originalEmulator = process.env.FUNCTIONS_EMULATOR
  const originalKService = process.env.K_SERVICE
  const originalProject = process.env.GCLOUD_PROJECT

  beforeEach(() => {
    clearRateLimitsForTests()
    delete process.env.FUNCTIONS_EMULATOR
    delete process.env.K_SERVICE
  })

  afterEach(() => {
    clearRateLimitsForTests()
    if (originalEmulator === undefined) {
      delete process.env.FUNCTIONS_EMULATOR
    } else {
      process.env.FUNCTIONS_EMULATOR = originalEmulator
    }
    if (originalProject === undefined) delete process.env.GCLOUD_PROJECT
    else process.env.GCLOUD_PROJECT = originalProject
    if (originalKService === undefined) {
      delete process.env.K_SERVICE
    } else {
      process.env.K_SERVICE = originalKService
    }
  })

  it('exports expected DAILY_CALLABLE_OPTIONS defaults', () => {
    expect(DAILY_CALLABLE_OPTIONS.region).toBe('us-west1')
    expect(DAILY_CALLABLE_OPTIONS.maxInstances).toBe(5)
    expect(DAILY_CALLABLE_OPTIONS.concurrency).toBe(80)
    expect(DAILY_CALLABLE_OPTIONS.timeoutSeconds).toBe(15)
    expect(DAILY_CALLABLE_OPTIONS.memory).toBe('512MiB')
    expect(DAILY_CALLABLE_OPTIONS.cors).toEqual([
      'https://aggieguessr.web.app',
      'https://aggieguessr.firebaseapp.com',
    ])
    expect(DAILY_CALLABLE_OPTIONS.enforceAppCheck).toBe(true)
  })

  it('maps every DailyErrorCode to the expected HttpsError code with structured details', () => {
    const cases: readonly (readonly [DailyErrorCode, FunctionsErrorCode])[] = [
      ['unauthenticated', 'unauthenticated'],
      ['app_check_failed', 'permission-denied'],
      ['invalid_argument', 'invalid-argument'],
      ['challenge_missing', 'not-found'],
      ['stale_day', 'failed-precondition'],
      ['stale_revision', 'failed-precondition'],
      ['round_out_of_order', 'failed-precondition'],
      ['attempt_expired', 'failed-precondition'],
      ['attempt_completed', 'failed-precondition'],
      ['rate_limited', 'resource-exhausted'],
      ['internal', 'internal'],
    ]

    for (const [domainCode, expectedHttpsCode] of cases) {
      const error = new DailyDomainError(domainCode, `msg:${domainCode}`, {
        day: '2026-12-29',
        retryable: false,
      })
      const mapped = toHttpsError(error)
      expect(mapped).toBeInstanceOf(HttpsError)
      expect(mapped.code).toBe(expectedHttpsCode)
      expect(mapped.message).toBe(`msg:${domainCode}`)
      expect(mapped.details).toEqual({
        code: domainCode,
        message: `msg:${domainCode}`,
        day: '2026-12-29',
        retryable: false,
      })
    }
  })

  it('passes through existing HttpsError instances', () => {
    const original = new HttpsError('already-exists', 'already here', { foo: 'bar' })
    expect(toHttpsError(original)).toBe(original)
  })

  it('sanitizes unknown errors into internal HttpsError', () => {
    const mapped = toHttpsError(new Error('secret database stack'))
    expect(mapped).toBeInstanceOf(HttpsError)
    expect(mapped.code).toBe('internal')
    expect(mapped.message).not.toContain('secret')
    expect(mapped.details).toEqual({
      code: 'internal',
      message: mapped.message,
      retryable: true,
    })
  })

  it('enforces authentication and returns verified uid', () => {
    expect(() => assertAuthenticated(makeRequest())).toThrowError(DailyDomainError)
    try {
      assertAuthenticated(makeRequest())
    } catch (error) {
      expect(error).toBeInstanceOf(DailyDomainError)
      expect((error as DailyDomainError).code).toBe('unauthenticated')
    }

    expect(() =>
      assertAuthenticated(
        makeRequest({
          auth: { uid: '   ', token: {} as never, rawToken: 'tok' },
        }),
      ),
    ).toThrowError(DailyDomainError)

    expect(
      assertAuthenticated(
        makeRequest({
          auth: { uid: 'anon-uid-123', token: {} as never, rawToken: 'tok' },
        }),
      ),
    ).toBe('anon-uid-123')
  })

  it('enforces App Check outside emulator and skips in emulator', () => {
    expect(() => assertAppCheck(makeRequest())).toThrowError(DailyDomainError)
    try {
      assertAppCheck(makeRequest())
    } catch (error) {
      expect((error as DailyDomainError).code).toBe('app_check_failed')
    }

    expect(() =>
      assertAppCheck(
        makeRequest({
          app: { appId: '1:123:web:abc', token: {} as never },
        }),
      ),
    ).not.toThrow()

    process.env.FUNCTIONS_EMULATOR = 'true'
    process.env.K_SERVICE = 'getdaily'
    process.env.GCLOUD_PROJECT = 'demo-aggieguessr'
    expect(() => assertAppCheck(makeRequest())).not.toThrow()

    process.env.GCLOUD_PROJECT = 'aggieguessr'
    expect(() => assertAppCheck(makeRequest())).toThrowError(DailyDomainError)
    try {
      assertAppCheck(makeRequest())
    } catch (error) {
      expect((error as DailyDomainError).code).toBe('app_check_failed')
    }
  })

  it('supports isolated per-endpoint rate limit buckets and limits', () => {
    for (let i = 0; i < 10; i += 1) {
      assertRateLimit('daily:submitRound:uid-1', { maxRequests: 10, nowMs: 1_000 + i })
    }
    expect(() =>
      assertRateLimit('daily:submitRound:uid-1', { maxRequests: 10, nowMs: 1_020 }),
    ).toThrowError(DailyDomainError)

    // A separate endpoint key for the same uid keeps its own limit.
    for (let i = 0; i < 20; i += 1) {
      assertRateLimit('daily:getDaily:uid-1', { maxRequests: 20, nowMs: 1_000 + i })
    }
    expect(() =>
      assertRateLimit('daily:getDaily:uid-1', { maxRequests: 20, nowMs: 1_025 }),
    ).toThrowError(DailyDomainError)
  })

  it('enforces per-key sliding-window rate limits and evicts stale buckets', () => {
    assertRateLimit('uid-1', { maxRequests: 2, windowMs: 1_000, nowMs: 100 })
    assertRateLimit('uid-1', { maxRequests: 2, windowMs: 1_000, nowMs: 500 })

    // Different key is isolated.
    expect(() =>
      assertRateLimit('uid-2', { maxRequests: 2, windowMs: 1_000, nowMs: 500 }),
    ).not.toThrow()

    // Third request inside window fails with rate_limited.
    try {
      assertRateLimit('uid-1', { maxRequests: 2, windowMs: 1_000, nowMs: 900 })
      expect.unreachable('Expected rate limit error')
    } catch (error) {
      expect(error).toBeInstanceOf(DailyDomainError)
      expect((error as DailyDomainError).code).toBe('rate_limited')
      expect((error as DailyDomainError).details.retryable).toBe(true)
    }

    // First request at 100 expires once nowMs reaches 1_100.
    expect(() =>
      assertRateLimit('uid-1', { maxRequests: 2, windowMs: 1_000, nowMs: 1_100 }),
    ).not.toThrow()
  })

  it('bounds memory by sweeping stale buckets over time', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    try {
      for (let i = 0; i < 300; i += 1) {
        assertRateLimit(`old-${i}`, { maxRequests: 1, windowMs: 100, nowMs: 1_000 })
      }
      // Advancing past windowMs triggers sweep on subsequent calls without error.
      expect(() =>
        assertRateLimit('old-0', { maxRequests: 1, windowMs: 100, nowMs: 10_000 }),
      ).not.toThrow()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('platform/validation', () => {
  const validPin = { lat: 38.5382, lng: -121.7517 }
  const validSubmitPayload = {
    day: '2026-12-29',
    revision: 'rev-2026-12-29.v1',
    index: 0,
    operationId: 'op_round_0_abc123',
    pin: validPin,
  }

  function expectInvalidArgument(fn: () => unknown): void {
    try {
      fn()
      expect.unreachable('Expected invalid_argument DailyDomainError')
    } catch (error) {
      expect(error).toBeInstanceOf(DailyDomainError)
      expect((error as DailyDomainError).code).toBe('invalid_argument')
    }
  }

  describe('validateGetDailyRequest', () => {
    it('accepts empty/undefined/null and valid day', () => {
      expect(validateGetDailyRequest(undefined)).toEqual({})
      expect(validateGetDailyRequest(null)).toEqual({})
      expect(validateGetDailyRequest({})).toEqual({})
      expect(validateGetDailyRequest({ day: '2026-12-29' })).toEqual({ day: '2026-12-29' })
    })

    it('rejects invalid day keys, non-objects, and extra fields', () => {
      expectInvalidArgument(() => validateGetDailyRequest('2026-12-29'))
      expectInvalidArgument(() => validateGetDailyRequest([]))
      expectInvalidArgument(() => validateGetDailyRequest({ day: '2026-02-30' }))
      expectInvalidArgument(() => validateGetDailyRequest({ day: '2026-12-29T00:00:00Z' }))
      expectInvalidArgument(() => validateGetDailyRequest({ uid: 'forged-uid' }))
      expectInvalidArgument(() => validateGetDailyRequest({ score: 5000 }))
    })
  })

  describe('validateBeginRoundRequest', () => {
    it('accepts valid payload', () => {
      expect(
        validateBeginRoundRequest({
          day: '2026-12-29',
          revision: 'v1',
          index: 4,
        }),
      ).toEqual({
        day: '2026-12-29',
        revision: 'v1',
        index: 4,
      })
    })

    it('rejects missing fields, bad index/revision/day, and forged fields', () => {
      expectInvalidArgument(() => validateBeginRoundRequest(null))
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-12-29', revision: 'v1' }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-12-29', revision: 'v1', index: -1 }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-12-29', revision: 'v1', index: 5 }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-12-29', revision: 'v1', index: 1.5 }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-12-29', revision: 'v1', index: Number.NaN }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-12-29', revision: 'bad rev', index: 0 }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({ day: '2026-13-01', revision: 'v1', index: 0 }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({
          day: '2026-12-29',
          revision: 'v1',
          index: 0,
          deadlineMs: 9999999999999,
        }),
      )
      expectInvalidArgument(() =>
        validateBeginRoundRequest({
          day: '2026-12-29',
          revision: 'v1',
          index: 0,
          uid: 'spoofed',
        }),
      )
    })
  })

  describe('validateSubmitRoundRequestShape & validateSubmitRoundRequest', () => {
    it('accepts valid pin and null pin', () => {
      expect(validateSubmitRoundRequest(validSubmitPayload, DEFAULT_DAILY_BOUNDS)).toEqual(
        validSubmitPayload,
      )
      expect(
        validateSubmitRoundRequest({ ...validSubmitPayload, pin: null }, DEFAULT_DAILY_BOUNDS),
      ).toEqual({
        ...validSubmitPayload,
        pin: null,
      })
    })

    it('validates shape before challenge bounds check', () => {
      const outsideCampus = { lat: 38.6, lng: -121.8 }
      const shape = validateSubmitRoundRequestShape({
        ...validSubmitPayload,
        pin: outsideCampus,
      })
      expect(shape.pin).toEqual(outsideCampus)
      expectInvalidArgument(() => assertValidPin(shape.pin, DEFAULT_DAILY_BOUNDS))
      expectInvalidArgument(() =>
        validateSubmitRoundRequest(
          { ...validSubmitPayload, pin: outsideCampus },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
    })

    it('rejects fabricated scores, identity, status, deadline, and answer fields', () => {
      const forgedExtras = [
        { score: 1000 },
        { points: 1000 },
        { totalScore: 5000 },
        { distanceMeters: 0 },
        { uid: 'other-user' },
        { status: 'completed' },
        { deadline: 9999999999999 },
        { deadlineMs: 9999999999999 },
        { answer: validPin },
        { startPoint: validPin },
      ]
      for (const extra of forgedExtras) {
        expectInvalidArgument(() =>
          validateSubmitRoundRequest({ ...validSubmitPayload, ...extra }, DEFAULT_DAILY_BOUNDS),
        )
      }
    })

    it('rejects extra pin keys, NaN, Infinity, invalid operationId, and missing pin', () => {
      expectInvalidArgument(() => {
        const { pin: _pin, ...withoutPin } = validSubmitPayload
        return validateSubmitRoundRequest(withoutPin, DEFAULT_DAILY_BOUNDS)
      })
      expectInvalidArgument(() =>
        validateSubmitRoundRequest(
          { ...validSubmitPayload, pin: { ...validPin, score: 1000 } },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
      expectInvalidArgument(() =>
        validateSubmitRoundRequest(
          { ...validSubmitPayload, pin: { lat: Number.NaN, lng: validPin.lng } },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
      expectInvalidArgument(() =>
        validateSubmitRoundRequest(
          { ...validSubmitPayload, pin: { lat: validPin.lat, lng: Number.POSITIVE_INFINITY } },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
      expectInvalidArgument(() =>
        validateSubmitRoundRequest(
          { ...validSubmitPayload, operationId: 'short' },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
      expectInvalidArgument(() =>
        validateSubmitRoundRequest(
          { ...validSubmitPayload, operationId: 'bad operation id!' },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
    })
  })

  describe('assertValidPin', () => {
    it('accepts null and inclusive boundary points, rejects outside points', () => {
      expect(assertValidPin(null, DEFAULT_DAILY_BOUNDS)).toBeNull()
      expect(
        assertValidPin(
          { lat: DEFAULT_DAILY_BOUNDS.south, lng: DEFAULT_DAILY_BOUNDS.west },
          DEFAULT_DAILY_BOUNDS,
        ),
      ).toEqual({ lat: DEFAULT_DAILY_BOUNDS.south, lng: DEFAULT_DAILY_BOUNDS.west })
      expect(
        assertValidPin(
          { lat: DEFAULT_DAILY_BOUNDS.north, lng: DEFAULT_DAILY_BOUNDS.east },
          DEFAULT_DAILY_BOUNDS,
        ),
      ).toEqual({ lat: DEFAULT_DAILY_BOUNDS.north, lng: DEFAULT_DAILY_BOUNDS.east })
      expectInvalidArgument(() =>
        assertValidPin(
          { lat: DEFAULT_DAILY_BOUNDS.north + 0.0001, lng: DEFAULT_DAILY_BOUNDS.east },
          DEFAULT_DAILY_BOUNDS,
        ),
      )
    })
  })
})
