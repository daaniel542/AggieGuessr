import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DAILY_ROUND_COUNT,
  DAILY_ROUND_DURATION_MS,
  DAILY_SCORING_VERSION,
  DEFAULT_DAILY_BOUNDS,
  STATS_CACHE_TTL_MS,
  TIMEOUT_GRACE_MS,
  getNextPacificMidnightMs,
  getPacificDateKey,
  getPacificMidnightMs,
  type DailyDateKey,
  type DailyPoint,
  type DailySafeAsset,
  type DailySafeMedia,
  type GetDailyResponse,
} from '../../shared/daily.ts'
import { scoreRoundGuess } from '../../shared/scoring.ts'
import {
  getAttemptDocRef,
  handleBeginRound,
  handleGetDaily,
  handleSubmitRound,
  type StoredAttemptDoc,
} from '../../functions/src/attempts/index.ts'
import {
  CHALLENGE_COLLECTION,
  assertNoAnswerLeak,
  clearChallengeCacheForTests,
  getChallengeCacheStats,
  loadDailyChallenge,
  toSafeMedia,
  type StoredDailyChallenge,
  type StoredRoundRecord,
} from '../../functions/src/challenge/index.ts'
import { DailyDomainError } from '../../functions/src/platform/index.ts'
import {
  readStatsSummary,
  recomputeStatsFromScores,
} from '../../functions/src/statistics/index.ts'
import {
  loadPersonalResults,
  loadStatsSnapshot,
  savePersonalResults,
  saveStatsSnapshot,
  type StorageLike,
} from '../../src/daily/cache.ts'
import { createSingleFlight } from '../../src/daily/operations.ts'

const PROJECT_ID = 'demo-aggieguessr-integration'
const TEST_DAY: DailyDateKey = '2026-06-15'
const TEST_REVISION = 'rev-2026-06-15-int-v1'
const DAY_START_MS = getPacificMidnightMs(2026, 6, 15)
const NOON_MS = DAY_START_MS + 12 * 3_600_000
const NEXT_MIDNIGHT_MS = getNextPacificMidnightMs(NOON_MS)

const ROUND_POINTS: readonly DailyPoint[] = [
  { lat: 38.5382, lng: -121.7617 },
  { lat: 38.5396, lng: -121.7497 },
  { lat: 38.5356, lng: -121.7545 },
  { lat: 38.5419, lng: -121.7582 },
  { lat: 38.5335, lng: -121.7478 },
]

function makeAsset(index: number): DailySafeAsset {
  return {
    id: `opaque-asset-${index}`,
    url: `/media/v1/hash-${index}.jpg`,
    kind: 'photo',
    width: 1600,
    height: 1200,
    alt: `Campus view ${index + 1}`,
    credit: {
      sourceUrl: `https://example.edu/source-${index}`,
      creator: 'UC Davis Photographer',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      edits: 'Resized and stripped EXIF',
      verifiedAt: '2026-06-01',
    },
  }
}

function makeChallenge(
  day: DailyDateKey = TEST_DAY,
  revision: string = TEST_REVISION,
): StoredDailyChallenge {
  const assets: Record<string, DailySafeAsset> = {}
  const rounds: StoredRoundRecord[] = []
  const roundIds: string[] = []
  const dayStart = (() => {
    const [y, m, d] = day.split('-').map(Number)
    return getPacificMidnightMs(y, m, d)
  })()

  for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
    const asset = makeAsset(i)
    assets[asset.id] = asset
    const roundId = `round-${day}-${i}`
    roundIds.push(roundId)
    rounds.push({
      roundId,
      kind: 'photo',
      label: `CONFIDENTIAL_LABEL_${i + 1}`,
      revealNote: `CONFIDENTIAL_NOTE_${i + 1}`,
      startPoint: ROUND_POINTS[i],
      safeRound: {
        kind: 'photo',
        id: roundId,
        assetId: asset.id,
      },
    })
  }

  return {
    day,
    revision,
    scoringVersion: DAILY_SCORING_VERSION,
    bounds: DEFAULT_DAILY_BOUNDS,
    roundIds,
    rounds,
    assets,
    createdAtMs: dayStart - 3_600_000,
    publishedBy: 'integration-test',
  }
}

interface MockEntry {
  data: unknown
  version: number
}

interface FakeDocRef {
  readonly path: string
  collection(name: string): FakeCollectionRef
  get(): Promise<{ exists: boolean; data(): unknown }>
}

interface FakeCollectionRef {
  readonly path: string
  doc(id: string): FakeDocRef
}

/**
 * Optimistic-concurrency transactional in-memory Firestore mock.
 * - Enforces Firestore's read-before-write rule inside transactions.
 * - Tracks per-document version numbers and retries on write conflicts.
 * - Counts logical reads, writes, transactions, and retries accurately.
 */
function createTransactionalMockFirestore(options?: { maxRetries?: number }) {
  const maxRetries = options?.maxRetries ?? 25
  const store = new Map<string, MockEntry>()
  const counts = {
    reads: 0,
    writes: 0,
    transactions: 0,
    retries: 0,
    docReads: new Map<string, number>(),
  }

  const clone = <T,>(value: T): T =>
    value === undefined ? value : structuredClone(value)

  const recordRead = (path: string) => {
    counts.reads += 1
    counts.docReads.set(path, (counts.docReads.get(path) ?? 0) + 1)
  }

  const makeDocRef = (path: string): FakeDocRef => ({
    path,
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
    get: async () => {
      recordRead(path)
      const entry = store.get(path)
      return {
        exists: entry !== undefined,
        data: () => (entry ? clone(entry.data) : undefined),
      }
    },
  })

  const makeCollectionRef = (path: string): FakeCollectionRef => ({
    path,
    doc: (id: string) => makeDocRef(`${path}/${id}`),
  })

  const db = {
    collection: (name: string) => makeCollectionRef(name),
    runTransaction: async <T>(
      updateFn: (tx: {
        get(ref: FakeDocRef): Promise<{ exists: boolean; data(): unknown }>
        set(ref: FakeDocRef, data: unknown): void
      }) => Promise<T>,
    ): Promise<T> => {
      counts.transactions += 1
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        let hasWritten = false
        const readVersions = new Map<string, number>()
        const pendingWrites = new Map<string, unknown>()

        const tx = {
          get: async (ref: FakeDocRef) => {
            if (hasWritten) {
              throw new Error(
                `Transaction violation: tx.get("${ref.path}") called after tx.set()`,
              )
            }
            recordRead(ref.path)
            const entry = store.get(ref.path)
            readVersions.set(ref.path, entry?.version ?? 0)
            // Yield microtask to let concurrent callers interleave and test OCC retries.
            await Promise.resolve()
            return {
              exists: entry !== undefined,
              data: () => (entry ? clone(entry.data) : undefined),
            }
          },
          set: (ref: FakeDocRef, data: unknown) => {
            hasWritten = true
            pendingWrites.set(ref.path, clone(data))
          },
        }

        const result = await updateFn(tx)

        let conflicted = false
        for (const [path, version] of readVersions) {
          const currentVersion = store.get(path)?.version ?? 0
          if (currentVersion !== version) {
            conflicted = true
            break
          }
        }

        if (conflicted) {
          counts.retries += 1
          continue
        }

        for (const [path, value] of pendingWrites) {
          const nextVersion = (store.get(path)?.version ?? 0) + 1
          store.set(path, { data: value, version: nextVersion })
          counts.writes += 1
        }
        return result
      }
      throw new Error('Transaction aborted: exceeded max retries')
    },
  } as unknown as Firestore

  return {
    db,
    counts,
    seedChallenge(challenge: StoredDailyChallenge) {
      store.set(`${CHALLENGE_COLLECTION}/${challenge.day}`, {
        data: clone(challenge),
        version: 1,
      })
    },
    getRaw<T>(path: string): T | undefined {
      const entry = store.get(path)
      return entry ? clone(entry.data as T) : undefined
    },
  }
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
    get length() {
      return map.size
    },
    key: (index) => [...map.keys()][index] ?? null,
  }
}

function assertNoGuessingLeak(
  payload: unknown,
  media: DailySafeMedia | null,
  currentIndex: number,
  day: DailyDateKey,
): void {
  if (media !== null) {
    assertNoAnswerLeak(media)
    expect(media.roundNumber).toBe(currentIndex + 1)
    expect(media.roundId).toBe(`round-${day}-${currentIndex}`)
    const mediaSerialized = JSON.stringify(media)
    expect(mediaSerialized).not.toContain('CONFIDENTIAL_LABEL_')
    expect(mediaSerialized).not.toContain('CONFIDENTIAL_NOTE_')
    expect(mediaSerialized).not.toContain('"camera"')
    expect(mediaSerialized).not.toContain('"startPoint"')
    expect(mediaSerialized).not.toContain('"revealNote"')
    expect(mediaSerialized).not.toContain('"sourceUrl"')
    for (const asset of Object.values(media.assets)) {
      expect(asset.credit.sourceUrl).toBeUndefined()
    }
  }
  const serialized = JSON.stringify(payload)
  // Ensure current and future rounds' answers/assets never leak anywhere in the response.
  for (let upcoming = currentIndex; upcoming < DAILY_ROUND_COUNT; upcoming += 1) {
    expect(serialized).not.toContain(`CONFIDENTIAL_LABEL_${upcoming + 1}`)
    expect(serialized).not.toContain(`CONFIDENTIAL_NOTE_${upcoming + 1}`)
    if (upcoming > currentIndex) {
      expect(serialized).not.toContain(`round-${day}-${upcoming}`)
      expect(serialized).not.toContain(`opaque-asset-${upcoming}`)
    }
  }
}

async function expectDomainError(
  promise: Promise<unknown>,
  expectedCode: DailyDomainError['code'],
): Promise<DailyDomainError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(DailyDomainError)
    const domainError = error as DailyDomainError
    expect(domainError.code).toBe(expectedCode)
    return domainError
  }
  throw new Error(`Expected DailyDomainError("${expectedCode}") but resolved`)
}

describe('daily-flow integration (mock transactional Firestore)', () => {
  beforeEach(() => {
    clearChallengeCacheForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('gives two distinct UIDs the exact same 5 rounds in order, persists completion on refresh, and aggregates exact N=2 stats', async () => {
    const mock = createTransactionalMockFirestore()
    const challenge = makeChallenge(TEST_DAY, TEST_REVISION)
    mock.seedChallenge(challenge)

    // Verify loadDailyChallenge warms cache with a single Firestore read for both players.
    const loadedA = await loadDailyChallenge(mock.db, TEST_DAY, {
      nowMs: NOON_MS,
      projectId: PROJECT_ID,
    })
    const loadedB = await loadDailyChallenge(mock.db, TEST_DAY, {
      nowMs: NOON_MS + 1_000,
      projectId: PROJECT_ID,
    })
    expect(loadedA).toEqual(challenge)
    expect(loadedB).toEqual(challenge)
    expect(mock.counts.docReads.get(`${CHALLENGE_COLLECTION}/${TEST_DAY}`)).toBe(1)
    expect(getChallengeCacheStats().entries).toBe(1)

    const uidA = 'uid-player-alpha'
    const uidB = 'uid-player-beta'

    // Both start with clean not_started state (no guess consumed).
    const initialA = await handleGetDaily(
      { db: mock.db, uid: uidA, nowMs: NOON_MS, projectId: PROJECT_ID },
      {},
    )
    const initialB = await handleGetDaily(
      { db: mock.db, uid: uidB, nowMs: NOON_MS, projectId: PROJECT_ID },
      {},
    )
    expect(initialA.status).toBe('not_started')
    expect(initialB.status).toBe('not_started')
    expect(initialA.currentMedia).not.toBeNull()
    expect(initialB.currentMedia).toEqual(initialA.currentMedia)
    assertNoGuessingLeak(initialA, initialA.currentMedia, 0, TEST_DAY)
    assertNoGuessingLeak(initialB, initialB.currentMedia, 0, TEST_DAY)
    expect(initialA.stats).toBeNull()
    expect(initialB.stats).toBeNull()

    const orderA: string[] = []
    const orderB: string[] = []

    const guessesA: readonly (DailyPoint | null)[] = [
      ROUND_POINTS[0],
      { lat: ROUND_POINTS[1].lat + 0.0005, lng: ROUND_POINTS[1].lng },
      { lat: ROUND_POINTS[2].lat, lng: ROUND_POINTS[2].lng + 0.002 },
      null,
      { lat: ROUND_POINTS[4].lat + 0.00005, lng: ROUND_POINTS[4].lng },
    ]
    const guessesB: readonly (DailyPoint | null)[] = [
      { lat: ROUND_POINTS[0].lat + 0.001, lng: ROUND_POINTS[0].lng },
      ROUND_POINTS[1],
      { lat: ROUND_POINTS[2].lat + 0.0001, lng: ROUND_POINTS[2].lng },
      ROUND_POINTS[3],
      { lat: ROUND_POINTS[4].lat + 0.004, lng: ROUND_POINTS[4].lng },
    ]

    let nowA = NOON_MS + 5_000
    let scoreA = 0
    for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
      const begin = await handleBeginRound(
        { db: mock.db, uid: uidA, nowMs: nowA, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      assertNoGuessingLeak(begin, begin.media, i, TEST_DAY)
      orderA.push(begin.media!.roundId)

      // Mid-round resume getDaily.currentMedia must also omit credit.sourceUrl.
      if (i === 0) {
        const resumeA = await handleGetDaily(
          { db: mock.db, uid: uidA, nowMs: nowA + 1_000, projectId: PROJECT_ID },
          {},
        )
        assertNoGuessingLeak(resumeA, resumeA.currentMedia, i, TEST_DAY)
      }

      nowA += 10_000
      scoreA += scoreRoundGuess(guessesA[i], ROUND_POINTS[i]).points
      const submit = await handleSubmitRound(
        { db: mock.db, uid: uidA, nowMs: nowA, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: i,
          operationId: `alpha-op-${i}`,
          pin: guessesA[i],
        },
      )
      // Post-guess result.media retains credit.sourceUrl for Recap/PhotoInfo attribution.
      expect(submit.result?.media?.assets[`opaque-asset-${i}`]?.credit.sourceUrl).toBe(
        `https://example.edu/source-${i}`,
      )
      if (i < DAILY_ROUND_COUNT - 1) {
        assertNoGuessingLeak(submit.nextMedia, submit.nextMedia, i + 1, TEST_DAY)
        expect(submit.stats).toBeNull()
      } else {
        expect(submit.status).toBe('completed')
        expect(submit.nextMedia).toBeNull()
        expect(submit.totalScore).toBe(scoreA)
        expect(submit.stats).toEqual({
          count: 1,
          sum: scoreA,
          sumSquares: scoreA * scoreA,
          mean: scoreA,
          standardDeviation: 0,
          updatedAtMs: nowA,
        })
      }
      nowA += 3_000
    }

    // Refresh after completion -> still completed with exact results and N=1 stats.
    const refreshA = await handleGetDaily(
      { db: mock.db, uid: uidA, nowMs: nowA + 30_000, projectId: PROJECT_ID },
      {},
    )
    expect(refreshA.status).toBe('completed')
    expect(refreshA.currentMedia).toBeNull()
    expect(refreshA.results).toHaveLength(DAILY_ROUND_COUNT)
    expect(refreshA.totalScore).toBe(scoreA)
    expect(refreshA.stats?.count).toBe(1)
    expect(refreshA.stats?.sum).toBe(scoreA)
    expect(refreshA.stats?.sumSquares).toBe(scoreA * scoreA)

    // Second player plays all 5 rounds and finishes -> N=2 with exact recomputed moments.
    let nowB = NOON_MS + 60_000
    let scoreB = 0
    for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
      const begin = await handleBeginRound(
        { db: mock.db, uid: uidB, nowMs: nowB, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      assertNoGuessingLeak(begin, begin.media, i, TEST_DAY)
      orderB.push(begin.media!.roundId)

      nowB += 8_000
      scoreB += scoreRoundGuess(guessesB[i], ROUND_POINTS[i]).points
      const submit = await handleSubmitRound(
        { db: mock.db, uid: uidB, nowMs: nowB, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: i,
          operationId: `beta-op-${i}`,
          pin: guessesB[i],
        },
      )
      if (i === DAILY_ROUND_COUNT - 1) {
        const expected = recomputeStatsFromScores([scoreA, scoreB], nowB)
        expect(submit.stats?.count).toBe(2)
        expect(submit.stats?.sum).toBe(expected.sum)
        expect(submit.stats?.sumSquares).toBe(expected.sumSquares)
        expect(submit.stats?.mean).toBeCloseTo(expected.mean!, 10)
        expect(submit.stats?.standardDeviation).toBeCloseTo(
          expected.standardDeviation!,
          10,
        )
      }
      nowB += 2_000
    }

    // Exact same 5 rounds in the exact same order.
    expect(orderA).toEqual(challenge.roundIds)
    expect(orderB).toEqual(orderA)

    // Confirm persisted summary matches direct read.
    const persisted = await readStatsSummary(mock.db, TEST_DAY)
    const expected = recomputeStatsFromScores([scoreA, scoreB], nowB - 2_000)
    expect(persisted?.count).toBe(2)
    expect(persisted?.sum).toBe(expected.sum)
    expect(persisted?.sumSquares).toBe(expected.sumSquares)
    expect(persisted?.mean).toBeCloseTo(expected.mean!, 10)
    expect(persisted?.standardDeviation).toBeCloseTo(expected.standardDeviation!, 10)

    // Only 1 challenge read across both entire games!
    expect(mock.counts.docReads.get(`${CHALLENGE_COLLECTION}/${TEST_DAY}`)).toBe(1)
  })

  it('handles simultaneous starts, duplicate final submits, and post-midnight lost response retry with zero extra stats write', async () => {
    const mock = createTransactionalMockFirestore()
    const nextDay = getPacificDateKey(NEXT_MIDNIGHT_MS + 1_000)
    mock.seedChallenge(makeChallenge(TEST_DAY, TEST_REVISION))
    mock.seedChallenge(makeChallenge(nextDay, 'rev-next-day'))

    const uid = 'uid-race-retry'
    let nowMs = NEXT_MIDNIGHT_MS - 300_000

    // Simultaneous beginRound calls for round 0 -> same original deadline, single write.
    const [b1, b2, b3] = await Promise.all([
      handleBeginRound(
        { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
      ),
      handleBeginRound(
        { db: mock.db, uid, nowMs: nowMs + 250, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
      ),
      handleBeginRound(
        { db: mock.db, uid, nowMs: nowMs + 500, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
      ),
    ])
    expect(b1.deadlineMs).toBe(b2.deadlineMs)
    expect(b2.deadlineMs).toBe(b3.deadlineMs)
    expect(mock.counts.writes).toBe(1)

    // Finish rounds 0..3.
    for (let i = 0; i < DAILY_ROUND_COUNT - 1; i += 1) {
      if (i > 0) {
        await handleBeginRound(
          { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
          { day: TEST_DAY, revision: TEST_REVISION, index: i },
        )
      }
      nowMs += 4_000
      await handleSubmitRound(
        { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: i,
          operationId: `race-op-${i}`,
          pin: ROUND_POINTS[i],
        },
      )
      nowMs += 2_000
    }

    // Start round 4 and fire 3 duplicate concurrent final submissions with the same opId.
    await handleBeginRound(
      { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 4 },
    )
    nowMs += 5_000
    const finalOpId = 'race-op-final-unique'
    const finals = await Promise.all([
      handleSubmitRound(
        { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 4, operationId: finalOpId, pin: ROUND_POINTS[4] },
      ),
      handleSubmitRound(
        { db: mock.db, uid, nowMs: nowMs + 100, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 4, operationId: finalOpId, pin: ROUND_POINTS[4] },
      ),
      handleSubmitRound(
        { db: mock.db, uid, nowMs: nowMs + 200, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 4, operationId: finalOpId, pin: ROUND_POINTS[4] },
      ),
    ])

    const freshFinals = finals.filter((r) => !r.idempotentReplay)
    const replayedFinals = finals.filter((r) => r.idempotentReplay)
    expect(freshFinals).toHaveLength(1)
    expect(replayedFinals).toHaveLength(2)
    for (const r of finals) {
      expect(r.status).toBe('completed')
      expect(r.totalScore).toBe(5000)
      expect(r.stats?.count).toBe(1)
      expect(r.stats?.sum).toBe(5000)
      expect(r.stats?.sumSquares).toBe(25_000_000)
    }

    // Simulate lost final response retried AFTER Pacific midnight.
    const writesBeforePostMidnightRetry = mock.counts.writes
    const postMidnightMs = NEXT_MIDNIGHT_MS + 30_000
    const receipt = await handleSubmitRound(
      { db: mock.db, uid, nowMs: postMidnightMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 4, operationId: finalOpId, pin: ROUND_POINTS[4] },
    )
    expect(receipt.idempotentReplay).toBe(true)
    expect(receipt.conflict).toBe(false)
    expect(receipt.day).toBe(TEST_DAY)
    expect(receipt.status).toBe('completed')
    expect(receipt.stats?.count).toBe(1)
    expect(mock.counts.writes).toBe(writesBeforePostMidnightRetry)

    // Brand-new submission for yesterday after midnight -> stale_day.
    await expectDomainError(
      handleSubmitRound(
        { db: mock.db, uid, nowMs: postMidnightMs, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: 4,
          operationId: 'brand-new-after-midnight',
          pin: ROUND_POINTS[4],
        },
      ),
      'stale_day',
    )
  })

  it('rejects out-of-order calls and handles grace-period timeout transitions accurately', async () => {
    const mock = createTransactionalMockFirestore()
    mock.seedChallenge(makeChallenge(TEST_DAY, TEST_REVISION))
    const uid = 'uid-timeout-order'

    // Stale/mismatched day on handleGetDaily must reject with stale_day (Bug #9).
    await expectDomainError(
      handleGetDaily(
        { db: mock.db, uid: 'uid-stale-get', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: '2026-06-14' },
      ),
      'stale_day',
    )
    await expectDomainError(
      handleGetDaily(
        { db: mock.db, uid: 'uid-stale-get', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: '2026-06-16' },
      ),
      'stale_day',
    )

    // Out-of-order begin & submit before round 0 starts.
    await expectDomainError(
      handleBeginRound(
        { db: mock.db, uid, nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 1 },
      ),
      'round_out_of_order',
    )
    await expectDomainError(
      handleSubmitRound(
        { db: mock.db, uid, nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0, operationId: 'early-submit-0', pin: ROUND_POINTS[0] },
      ),
      'round_out_of_order',
    )

    // Round 0: submitted within grace period (+3s) -> timeout_with_pin counts the pin.
    const begin0 = await handleBeginRound(
      { db: mock.db, uid, nowMs: NOON_MS, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    expect(begin0.deadlineMs).toBe(NOON_MS + DAILY_ROUND_DURATION_MS)
    const submit0 = await handleSubmitRound(
      { db: mock.db, uid, nowMs: begin0.deadlineMs! + 3_000, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0, operationId: 'timeout-grace-0', pin: ROUND_POINTS[0] },
    )
    expect(submit0.result?.reason).toBe('timeout_with_pin')
    expect(submit0.result?.points).toBe(1000)

    // Round 1: submitted past grace period (+6s) -> timeout_no_pin, 0 pts.
    const begin1 = await handleBeginRound(
      { db: mock.db, uid, nowMs: begin0.deadlineMs! + 5_000, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 1 },
    )
    const submit1 = await handleSubmitRound(
      {
        db: mock.db,
        uid,
        nowMs: begin1.deadlineMs! + TIMEOUT_GRACE_MS + 1_000,
        projectId: PROJECT_ID,
      },
      { day: TEST_DAY, revision: TEST_REVISION, index: 1, operationId: 'timeout-late-1', pin: ROUND_POINTS[1] },
    )
    expect(submit1.result?.reason).toBe('timeout_no_pin')
    expect(submit1.result?.points).toBe(0)
    expect(submit1.result?.guessPoint).toBeNull()
    expect(submit1.totalScore).toBe(1000)

    const stored = mock.getRaw<StoredAttemptDoc>(getAttemptDocRef(mock.db, TEST_DAY, uid).path)
    expect(stored?.results).toHaveLength(2)
  })

  it('respects Pacific DST spring-forward (23h) and fall-back (25h) midnight cutoffs', async () => {
    const mock = createTransactionalMockFirestore()

    // Spring-forward: 2026-03-08 (America/Los_Angeles jumps 02:00 PST -> 03:00 PDT, 23h day).
    const springDay: DailyDateKey = '2026-03-08'
    const springStart = getPacificMidnightMs(2026, 3, 8)
    const springEnd = getNextPacificMidnightMs(springStart)
    expect((springEnd - springStart) / 3_600_000).toBe(23)
    mock.seedChallenge(makeChallenge(springDay, 'rev-spring'))

    const springLate = await handleBeginRound(
      { db: mock.db, uid: 'uid-dst-spring', nowMs: springEnd - 45_000, projectId: PROJECT_ID },
      { day: springDay, revision: 'rev-spring', index: 0 },
    )
    expect(springLate.deadlineMs).toBe(springEnd)
    await expectDomainError(
      handleBeginRound(
        { db: mock.db, uid: 'uid-dst-spring', nowMs: springEnd + 1_000, projectId: PROJECT_ID },
        { day: springDay, revision: 'rev-spring', index: 0 },
      ),
      'stale_day',
    )

    // Fall-back: 2026-11-01 (America/Los_Angeles repeats 01:00-02:00, 25h day).
    const fallDay: DailyDateKey = '2026-11-01'
    const fallStart = getPacificMidnightMs(2026, 11, 1)
    const fallEnd = getNextPacificMidnightMs(fallStart)
    expect((fallEnd - fallStart) / 3_600_000).toBe(25)
    mock.seedChallenge(makeChallenge(fallDay, 'rev-fall'))

    const fallLate = await handleBeginRound(
      { db: mock.db, uid: 'uid-dst-fall', nowMs: fallEnd - 20_000, projectId: PROJECT_ID },
      { day: fallDay, revision: 'rev-fall', index: 0 },
    )
    expect(fallLate.deadlineMs).toBe(fallEnd)
    expect(getPacificDateKey(fallEnd - 1)).toBe(fallDay)
    expect(getPacificDateKey(fallEnd)).toBe('2026-11-02')
  })

  it('makes ZERO extra stats/getDaily calls across 10 reopenings inside the 5-minute TTL cache window', async () => {
    const storage = createMemoryStorage()
    const uid = 'uid-cache-10x'
    const mock = createTransactionalMockFirestore()
    mock.seedChallenge(makeChallenge(TEST_DAY, TEST_REVISION))

    let getDailyCalls = 0
    const singleFlight = createSingleFlight()

    const fetchDailyWithCache = async (nowMs: number): Promise<GetDailyResponse> => {
      return singleFlight.run(`getDaily:${TEST_DAY}`, async () => {
        const cachedPersonal = loadPersonalResults(storage, {
          projectId: PROJECT_ID,
          uid,
          day: TEST_DAY,
          revision: TEST_REVISION,
          nowMs,
        })
        const cachedStats = loadStatsSnapshot(storage, {
          projectId: PROJECT_ID,
          day: TEST_DAY,
          revision: TEST_REVISION,
          nowMs,
        })
        if (cachedPersonal && cachedStats && !cachedStats.stale) {
          return {
            serverTimeMs: cachedStats.snapshot.fetchedAtMs,
            day: cachedPersonal.day,
            resetAtMs: cachedPersonal.resetAtMs,
            revision: cachedPersonal.revision,
            scoringVersion: DAILY_SCORING_VERSION,
            bounds: DEFAULT_DAILY_BOUNDS,
            totalRounds: cachedPersonal.totalRounds,
            status: cachedPersonal.status,
            currentIndex: cachedPersonal.totalRounds,
            currentDeadlineMs: null,
            currentMedia: null,
            results: cachedPersonal.results,
            totalScore: cachedPersonal.totalScore,
            stats: cachedStats.snapshot.stats,
          }
        }

        getDailyCalls += 1
        const response = await handleGetDaily(
          { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
          {},
        )
        if (response.status === 'completed') {
          savePersonalResults(storage, {
            projectId: PROJECT_ID,
            uid,
            day: response.day,
            revision: response.revision,
            status: response.status,
            totalRounds: response.totalRounds,
            results: response.results,
            totalScore: response.totalScore,
            resetAtMs: response.resetAtMs,
            cachedAtMs: response.serverTimeMs,
          })
          saveStatsSnapshot(storage, {
            projectId: PROJECT_ID,
            day: response.day,
            revision: response.revision,
            stats: response.stats,
            fetchedAtMs: response.serverTimeMs,
            resetAtMs: response.resetAtMs,
          })
        }
        return response
      })
    }

    // Complete the 5-round game first.
    let nowMs = NOON_MS
    for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
      await handleBeginRound(
        { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      nowMs += 1_000
      const submitted = await handleSubmitRound(
        { db: mock.db, uid, nowMs, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: i,
          operationId: `cache-op-${i}`,
          pin: ROUND_POINTS[i],
        },
      )
      if (i === DAILY_ROUND_COUNT - 1) {
        // Seed browser cache directly from the 5th submitRound response (zero extra call).
        savePersonalResults(storage, {
          projectId: PROJECT_ID,
          uid,
          day: submitted.day,
          revision: submitted.revision,
          status: 'completed',
          totalRounds: DAILY_ROUND_COUNT,
          results: submitted.results,
          totalScore: submitted.totalScore,
          resetAtMs: submitted.resetAtMs,
          cachedAtMs: submitted.serverTimeMs,
        })
        saveStatsSnapshot(storage, {
          projectId: PROJECT_ID,
          day: submitted.day,
          revision: submitted.revision,
          stats: submitted.stats,
          fetchedAtMs: submitted.serverTimeMs,
          resetAtMs: submitted.resetAtMs,
        })
      }
      nowMs += 1_000
    }

    const readsBeforeReopens = mock.counts.reads

    // 10 reopenings inside the 5-minute TTL window -> 0 extra getDaily/stats calls.
    for (let reopen = 1; reopen <= 10; reopen += 1) {
      const reopenMs = nowMs + reopen * 25_000 // up to +250s (< 300s TTL)
      const res = await fetchDailyWithCache(reopenMs)
      expect(res.status).toBe('completed')
      expect(res.totalScore).toBe(5000)
      expect(res.stats?.count).toBe(1)
    }
    expect(getDailyCalls).toBe(0)
    expect(mock.counts.reads).toBe(readsBeforeReopens)

    // After the 5-minute TTL expires -> exactly 1 refresh call.
    const expiredMs = nowMs + STATS_CACHE_TTL_MS + 1_000
    const refreshed = await fetchDailyWithCache(expiredMs)
    expect(refreshed.status).toBe('completed')
    expect(getDailyCalls).toBe(1)
    expect(mock.counts.reads).toBeGreaterThan(readsBeforeReopens)

    // Verify sanitize helper directly strips every private field across all 5 rounds.
    const challenge = makeChallenge(TEST_DAY, TEST_REVISION)
    for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
      const safe = toSafeMedia(challenge, i)
      assertNoGuessingLeak(safe, safe, i, TEST_DAY)
    }
  })
})

const hasEmulators = Boolean(process.env.FIRESTORE_EMULATOR_HOST)

describe.skipIf(!hasEmulators)(
  'daily-flow integration (live Firebase Firestore emulator)',
  () => {
    it('completes a real emulator-backed 5-round flow when FIRESTORE_EMULATOR_HOST is set', async () => {
      const { createRequire } = await import('node:module')
      const req = createRequire(new URL('../../functions/package.json', import.meta.url))
      const { initializeApp, getApps } = req('firebase-admin/app')
      const { getFirestore } = req('firebase-admin/firestore')

      const projectId = process.env.GCLOUD_PROJECT ?? 'demo-aggieguessr'
      const app =
        getApps().find((a: { options: { projectId?: string } }) => a.options.projectId === projectId) ??
        initializeApp({ projectId })
      const db: Firestore = getFirestore(app)

      const nowMs = Date.now()
      const day = getPacificDateKey(nowMs)
      const revision = `rev-emu-${day}-${nowMs}`
      const challenge = makeChallenge(day, revision)
      await db.collection(CHALLENGE_COLLECTION).doc(day).set(challenge)

      clearChallengeCacheForTests()
      const uid = `emu-qa-${nowMs}`
      const start = await handleGetDaily({ db, uid, nowMs, projectId }, {})
      expect(start.day).toBe(day)

      let cursor = nowMs
      for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
        await handleBeginRound(
          { db, uid, nowMs: cursor, projectId },
          { day, revision, index: i },
        )
        cursor += 1_000
        await handleSubmitRound(
          { db, uid, nowMs: cursor, projectId },
          {
            day,
            revision,
            index: i,
            operationId: `emu-op-${nowMs}-${i}`,
            pin: ROUND_POINTS[i],
          },
        )
        cursor += 1_000
      }

      const after = await handleGetDaily({ db, uid, nowMs: cursor, projectId }, {})
      expect(after.status).toBe('completed')
      expect(after.totalScore).toBe(5000)
      expect(after.stats?.count).toBeGreaterThanOrEqual(1)
    })
  },
)
