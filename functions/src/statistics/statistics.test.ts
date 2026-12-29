import { describe, expect, it } from 'vitest'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import {
  STATS_DOC_ID,
  addScoreToStats,
  assertValidTotalScore,
  buildNormalCurvePoints,
  computePersonalDelta,
  createEmptyStatsRaw,
  getStatsDocRef,
  parseStatsDoc,
  readStatsInTransaction,
  readStatsSummary,
  recomputeStatsFromScores,
  toStatsSummary,
  writeStatsIncrementInTransaction,
} from './index.ts'

interface FakeDocSnapshot {
  readonly exists: boolean
  data(): Record<string, unknown> | undefined
}

interface FakeDocRef {
  readonly path: string
  get(): Promise<FakeDocSnapshot>
}

/** Minimal optimistic-locking Firestore mock for testing stats transactions. */
function createFakeFirestore() {
  const store = new Map<string, { data: Record<string, unknown>; version: number }>()

  const makeRef = (path: string): FakeDocRef => ({
    path,
    async get() {
      const entry = store.get(path)
      return {
        exists: entry !== undefined,
        data: () => (entry ? { ...entry.data } : undefined),
      }
    },
  })

  const db = {
    collection(col1: string) {
      return {
        doc(doc1: string) {
          return {
            collection(col2: string) {
              return {
                doc(doc2: string) {
                  return makeRef(`${col1}/${doc1}/${col2}/${doc2}`)
                },
              }
            },
          }
        },
      }
    },
  } as unknown as Firestore

  async function runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    const maxAttempts = 200
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const readVersions = new Map<string, number>()
      const pendingWrites = new Map<string, Record<string, unknown>>()

      const tx = {
        async get(ref: FakeDocRef): Promise<FakeDocSnapshot> {
          const entry = store.get(ref.path)
          readVersions.set(ref.path, entry?.version ?? 0)
          return {
            exists: entry !== undefined,
            data: () => (entry ? { ...entry.data } : undefined),
          }
        },
        set(ref: FakeDocRef, data: Record<string, unknown>) {
          pendingWrites.set(ref.path, { ...data })
        },
      } as unknown as Transaction

      const result = await fn(tx)

      // Yield asynchronously so concurrent callers actually contend on versions.
      await Promise.resolve()

      let conflicted = false
      for (const [path, seenVersion] of readVersions.entries()) {
        const currentVersion = store.get(path)?.version ?? 0
        if (currentVersion !== seenVersion) {
          conflicted = true
          break
        }
      }
      if (conflicted) {
        continue
      }

      for (const [path, data] of pendingWrites.entries()) {
        const nextVersion = (store.get(path)?.version ?? 0) + 1
        store.set(path, { data, version: nextVersion })
      }
      return result
    }
    throw new Error('Transaction exceeded max retry attempts')
  }

  return { db, store, runTransaction }
}

describe('statistics math', () => {
  it('computes exact moments for [0, 2500, 5000]', () => {
    const summary = recomputeStatsFromScores([0, 2500, 5000], 1_700_000_000_000)

    expect(summary.count).toBe(3)
    expect(summary.sum).toBe(7500)
    expect(summary.sumSquares).toBe(31_250_000)
    expect(summary.mean).toBe(2500)
    expect(summary.standardDeviation).toBeCloseTo(2041.241452, 5)
    expect(summary.updatedAtMs).toBe(1_700_000_000_000)
  })

  it('returns null mean and deviation for empty state', () => {
    const empty = createEmptyStatsRaw(1_700_000_000_000)
    const summary = toStatsSummary(empty)

    expect(summary).toEqual({
      count: 0,
      sum: 0,
      sumSquares: 0,
      mean: null,
      standardDeviation: null,
      updatedAtMs: 1_700_000_000_000,
    })
    expect(computePersonalDelta(2500, summary)).toBeNull()
    expect(recomputeStatsFromScores([], 1_700_000_000_000)).toEqual(summary)
  })

  it('handles 10+ identical scores with zero spread, null zScore, and empty curve', () => {
    const identical = Array.from({ length: 12 }, () => 3400)
    const summary = recomputeStatsFromScores(identical, 1_700_000_000_500)

    expect(summary.count).toBe(12)
    expect(summary.mean).toBe(3400)
    expect(summary.standardDeviation).toBe(0)

    const deltaExact = computePersonalDelta(3400, summary)
    expect(deltaExact).toEqual({ difference: 0, zScore: null })

    const deltaOther = computePersonalDelta(3500, summary)
    expect(deltaOther).toEqual({ difference: 100, zScore: null })

    expect(buildNormalCurvePoints(summary.mean!, summary.standardDeviation!)).toEqual([])
  })

  it('computes exact mean and population std dev across early counts 1-9', () => {
    const scores = [4120, 3890, 2500, 4990, 1200, 3005, 4500, 3333, 2750]
    let raw = createEmptyStatsRaw(1000)

    for (let i = 0; i < scores.length; i += 1) {
      raw = addScoreToStats(raw, scores[i], 1000 + i + 1)
      const summary = toStatsSummary(raw)
      const slice = scores.slice(0, i + 1)
      const expectedMean = slice.reduce((a, b) => a + b, 0) / slice.length
      const expectedVariance =
        slice.reduce((acc, x) => acc + (x - expectedMean) ** 2, 0) / slice.length
      const expectedStdDev = Math.sqrt(expectedVariance)

      expect(summary.count).toBe(i + 1)
      expect(summary.mean).toBeCloseTo(expectedMean, 10)
      expect(summary.standardDeviation).toBeCloseTo(expectedStdDev, 10)
      expect(summary.updatedAtMs).toBe(1000 + i + 1)
    }
  })

  it('computes full-precision personal difference and zScore for positive spread', () => {
    const summary = recomputeStatsFromScores([0, 2500, 5000], 10)
    const delta = computePersonalDelta(4000, summary)

    expect(delta).not.toBeNull()
    expect(delta!.difference).toBe(1500)
    expect(delta!.zScore).toBeCloseTo(1500 / summary.standardDeviation!, 12)
  })

  it('explicitly includes mean with y === 1 for narrow normal curves', () => {
    const mean = 3123.4
    const deviation = 5
    const points = buildNormalCurvePoints(mean, deviation, 51)

    expect(points.length).toBeGreaterThanOrEqual(51)
    expect(points[0].x).toBe(0)
    expect(points[points.length - 1].x).toBe(5000)

    for (let i = 1; i < points.length; i += 1) {
      expect(points[i].x).toBeGreaterThan(points[i - 1].x)
    }

    const peak = points.find((p) => p.x === mean)
    expect(peak).toBeDefined()
    expect(peak!.y).toBe(1)

    // Non-positive or non-finite deviation yields empty curve
    expect(buildNormalCurvePoints(2500, 0)).toEqual([])
    expect(buildNormalCurvePoints(2500, -10)).toEqual([])
    expect(buildNormalCurvePoints(2500, Number.NaN)).toEqual([])
    expect(buildNormalCurvePoints(Number.POSITIVE_INFINITY, 100)).toEqual([])
  })

  it('rejects invalid total scores with RangeError', () => {
    for (const invalid of [-1, 5001, Number.NaN, 12.5, Number.POSITIVE_INFINITY, -0.01]) {
      expect(() => assertValidTotalScore(invalid)).toThrow(RangeError)
      expect(() => addScoreToStats(createEmptyStatsRaw(0), invalid, 1)).toThrow(RangeError)
    }

    expect(assertValidTotalScore(0)).toBe(0)
    expect(assertValidTotalScore(-0)).toBe(0)
    expect(Object.is(assertValidTotalScore(-0), 0)).toBe(true)
    expect(assertValidTotalScore(5000)).toBe(5000)
  })
})

describe('statistics store', () => {
  it('targets days/{day}/stats/summary and rejects invalid date keys', () => {
    const { db } = createFakeFirestore()
    const ref = getStatsDocRef(db, '2026-12-29')
    expect(STATS_DOC_ID).toBe('summary')
    expect(ref.path).toBe('days/2026-12-29/stats/summary')
    expect(() => getStatsDocRef(db, '2026-02-30')).toThrow(RangeError)
    expect(() => getStatsDocRef(db, 'not-a-date')).toThrow(RangeError)
  })

  it('parses valid docs and rejects malformed docs', () => {
    expect(parseStatsDoc(undefined)).toBeNull()
    expect(parseStatsDoc({ count: -1, sum: 0, sumSquares: 0 })).toBeNull()
    expect(parseStatsDoc({ count: 1.5, sum: 100, sumSquares: 10_000 })).toBeNull()
    expect(parseStatsDoc({ count: 0, sum: 10, sumSquares: 100 })).toBeNull()
    expect(parseStatsDoc({ count: 1, sum: Number.NaN, sumSquares: 0 })).toBeNull()

    expect(
      parseStatsDoc({ count: 2, sum: 5000, sumSquares: 12_500_000 }, 999),
    ).toEqual({
      count: 2,
      sum: 5000,
      sumSquares: 12_500_000,
      updatedAtMs: 999,
    })

    expect(
      parseStatsDoc({
        count: 2,
        sum: 5000,
        sumSquares: 12_500_000,
        updatedAtMs: 12345,
      }),
    ).toEqual({
      count: 2,
      sum: 5000,
      sumSquares: 12_500_000,
      updatedAtMs: 12345,
    })
  })

  it('matches recomputeStatsFromScores exactly across 100 sequential finishes', async () => {
    const { db, runTransaction } = createFakeFirestore()
    const day = '2026-12-29'
    const baseTime = 1_700_000_000_000
    const scores = Array.from({ length: 100 }, (_, i) => (i * 173 + 42) % 5001)

    expect(await readStatsSummary(db, day)).toBeNull()

    let lastSummary = null
    for (let i = 0; i < scores.length; i += 1) {
      lastSummary = await runTransaction(async (tx) => {
        const existing = await readStatsInTransaction(tx, db, day)
        return writeStatsIncrementInTransaction(
          tx,
          db,
          day,
          existing,
          scores[i],
          baseTime + i,
        )
      })
    }

    const expected = recomputeStatsFromScores(scores, baseTime + 99)
    expect(lastSummary).toEqual(expected)
    expect(await readStatsSummary(db, day)).toEqual(expected)
  })

  it('matches recomputeStatsFromScores exactly across 100 concurrent finishes', async () => {
    const { db, runTransaction } = createFakeFirestore()
    const day = '2026-12-30'
    const baseTime = 1_700_000_500_000
    const scores = Array.from({ length: 100 }, (_, i) => (i * 257 + 19) % 5001)

    await Promise.all(
      scores.map((score, i) =>
        runTransaction(async (tx) => {
          const existing = await readStatsInTransaction(tx, db, day)
          return writeStatsIncrementInTransaction(
            tx,
            db,
            day,
            existing,
            score,
            baseTime + i,
          )
        }),
      ),
    )

    const stored = await readStatsSummary(db, day)
    const expected = recomputeStatsFromScores(scores, stored!.updatedAtMs)

    expect(stored).not.toBeNull()
    expect(stored!.count).toBe(expected.count)
    expect(stored!.sum).toBe(expected.sum)
    expect(stored!.sumSquares).toBe(expected.sumSquares)
    expect(stored!.mean).toBe(expected.mean)
    expect(stored!.standardDeviation).toBe(expected.standardDeviation)
  })
})
