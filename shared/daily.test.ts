import { describe, expect, it } from 'vitest'
import {
  computeDailyStatsSummary,
  getNextPacificMidnightMs,
  getPacificDateKey,
  getPacificMidnightMs,
  isDailyPointInBounds,
  isValidDateKey,
  isValidOperationId,
  DEFAULT_DAILY_BOUNDS,
} from './daily.ts'

describe('shared/daily Pacific clock', () => {
  it('formats standard winter PST date keys and midnights accurately', () => {
    // 2026-01-15T07:59:59Z is 2026-01-14 23:59:59 PST (UTC-8)
    const beforeMidnight = Date.UTC(2026, 0, 15, 7, 59, 59)
    expect(getPacificDateKey(beforeMidnight)).toBe('2026-01-14')
    expect(getNextPacificMidnightMs(beforeMidnight)).toBe(
      Date.UTC(2026, 0, 15, 8, 0, 0),
    )

    // 2026-01-15T08:00:00Z is 2026-01-15 00:00:00 PST
    const atMidnight = Date.UTC(2026, 0, 15, 8, 0, 0)
    expect(getPacificDateKey(atMidnight)).toBe('2026-01-15')
    expect(getNextPacificMidnightMs(atMidnight)).toBe(
      Date.UTC(2026, 0, 16, 8, 0, 0),
    )
  })

  it('handles spring-forward DST transition (2026-03-08: 23-hour local day)', () => {
    const startOfDstDay = getPacificMidnightMs(2026, 3, 8)
    // 2026-03-08 00:00 PST = 2026-03-08T08:00:00Z
    expect(startOfDstDay).toBe(Date.UTC(2026, 2, 8, 8, 0, 0))
    const nextMidnight = getNextPacificMidnightMs(startOfDstDay)
    // 2026-03-09 00:00 PDT = 2026-03-09T07:00:00Z (23 hours later)
    expect(nextMidnight).toBe(Date.UTC(2026, 2, 9, 7, 0, 0))
    expect(nextMidnight - startOfDstDay).toBe(23 * 3_600_000)
  })

  it('handles fall-back DST transition (2026-11-01: 25-hour local day)', () => {
    const startOfFallBack = getPacificMidnightMs(2026, 11, 1)
    // 2026-11-01 00:00 PDT = 2026-11-01T07:00:00Z
    expect(startOfFallBack).toBe(Date.UTC(2026, 10, 1, 7, 0, 0))
    const nextMidnight = getNextPacificMidnightMs(startOfFallBack)
    // 2026-11-02 00:00 PST = 2026-11-02T08:00:00Z (25 hours later)
    expect(nextMidnight).toBe(Date.UTC(2026, 10, 2, 8, 0, 0))
    expect(nextMidnight - startOfFallBack).toBe(25 * 3_600_000)
  })

  it('validates date keys and operation IDs strictly', () => {
    expect(isValidDateKey('2026-12-29')).toBe(true)
    expect(isValidDateKey('2026-02-29')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('26-12-29')).toBe(false)
    expect(isValidOperationId('op_12345678')).toBe(true)
    expect(isValidOperationId('short')).toBe(false)
    expect(isValidOperationId('bad spaces here')).toBe(false)
  })

  it('validates finite in-bounds points', () => {
    expect(
      isDailyPointInBounds({ lat: 38.537, lng: -121.749 }, DEFAULT_DAILY_BOUNDS),
    ).toBe(true)
    expect(
      isDailyPointInBounds({ lat: 38.6, lng: -121.749 }, DEFAULT_DAILY_BOUNDS),
    ).toBe(false)
    expect(
      isDailyPointInBounds({ lat: Number.NaN, lng: -121.749 }, DEFAULT_DAILY_BOUNDS),
    ).toBe(false)
  })
})

describe('shared/daily stats moments', () => {
  it('computes mean 2500 and population std dev 2041.24 for 0, 2500, 5000', () => {
    const summary = computeDailyStatsSummary({
      count: 3,
      sum: 0 + 2500 + 5000,
      sumSquares: 0 + 2500 ** 2 + 5000 ** 2,
      updatedAtMs: 1234,
    })
    expect(summary.count).toBe(3)
    expect(summary.mean).toBe(2500)
    expect(summary.standardDeviation).toBeCloseTo(2041.241452319315, 6)
    expect(summary.updatedAtMs).toBe(1234)
  })

  it('returns null moments for zero completions and clamps floating-point variance at zero', () => {
    const empty = computeDailyStatsSummary({
      count: 0,
      sum: 0,
      sumSquares: 0,
      updatedAtMs: 100,
    })
    expect(empty.mean).toBeNull()
    expect(empty.standardDeviation).toBeNull()

    const constant = computeDailyStatsSummary({
      count: 10,
      sum: 32000,
      sumSquares: 10 * 3200 * 3200 - 1e-6,
      updatedAtMs: 200,
    })
    expect(constant.mean).toBe(3200)
    expect(constant.standardDeviation).toBe(0)
  })
})
