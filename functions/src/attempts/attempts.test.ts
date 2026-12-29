import { Timestamp, type Firestore } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ATTEMPT_RETENTION_DAYS,
  DAILY_ROUND_COUNT,
  DAILY_ROUND_DURATION_MS,
  DAILY_SCORING_VERSION,
  DEFAULT_DAILY_BOUNDS,
  TIMEOUT_GRACE_MS,
  getNextPacificMidnightMs,
  getPacificDateKey,
  getPacificMidnightMs,
  type DailyPoint,
  type DailySafeAsset,
  type DailySafeMedia,
} from '../../../shared/daily.ts'
import { scoreRoundGuess } from '../../../shared/scoring.ts'
import {
  CHALLENGE_COLLECTION,
  assertNoAnswerLeak,
  clearChallengeCacheForTests,
  type StoredDailyChallenge,
  type StoredRoundRecord,
} from '../challenge/index.ts'
import { DailyDomainError } from '../platform/index.ts'
import { getStatsDocRef, readStatsSummary } from '../statistics/index.ts'
import {
  getAttemptDocRef,
  handleBeginRound,
  handleGetDaily,
  handleSubmitRound,
  type StoredAttemptDoc,
} from './index.ts'

const PROJECT_ID = 'demo-aggieguessr'
const TEST_DAY = '2026-06-15'
const TEST_REVISION = 'rev-2026-06-15-v1'
const DAY_START_MS = getPacificMidnightMs(2026, 6, 15)
const NOON_MS = DAY_START_MS + 12 * 3_600_000
const NEXT_MIDNIGHT_MS = getNextPacificMidnightMs(NOON_MS)

const ROUND_POINTS: readonly DailyPoint[] = [
  { lat: 38.5382, lng: -121.7617 }, // Memorial Union-ish
  { lat: 38.5396, lng: -121.7497 }, // Shields Library-ish
  { lat: 38.5356, lng: -121.7545 }, // Silo-ish
  { lat: 38.5419, lng: -121.7582 }, // ARC-ish
  { lat: 38.5335, lng: -121.7478 }, // Arboretum-ish
]

function makeAsset(index: number): DailySafeAsset {
  return {
    id: `asset-${index}`,
    url: `/media/hashed-round-${index}.jpg`,
    kind: 'photo',
    width: 1600,
    height: 1200,
    alt: `Campus scene ${index + 1}`,
    credit: {
      sourceUrl: `https://example.edu/photo-${index}`,
      creator: 'Aggie Photographer',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      edits: 'Cropped and resized',
      verifiedAt: '2026-06-01',
    },
  }
}

function makeChallenge(
  day: string = TEST_DAY,
  revision: string = TEST_REVISION,
): StoredDailyChallenge {
  const assets: Record<string, DailySafeAsset> = {}
  const rounds: StoredRoundRecord[] = []
  const roundIds: string[] = []

  for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
    const asset = makeAsset(i)
    assets[asset.id] = asset
    const roundId = `round-${i}`
    roundIds.push(roundId)
    rounds.push({
      roundId,
      kind: 'photo',
      label: `Secret Location ${i + 1}`,
      revealNote: `Reveal hint for location ${i + 1}`,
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
    createdAtMs: DAY_START_MS - 3_600_000,
    publishedBy: 'publisher-script',
  }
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

function createFakeFirestore() {
  const store = new Map<string, unknown>()
  const counts = {
    reads: 0,
    writes: 0,
    transactions: 0,
  }

  const clone = <T,>(value: T): T => {
    if (value instanceof Timestamp) {
      return Timestamp.fromMillis(value.toMillis()) as T
    }
    if (Array.isArray(value)) {
      return value.map((item) => clone(item)) as T
    }
    if (value !== null && typeof value === 'object') {
      const copy: Record<string, unknown> = {}
      for (const [key, entry] of Object.entries(value)) {
        copy[key] = clone(entry)
      }
      return copy as T
    }
    return value
  }

  const makeDocRef = (path: string): FakeDocRef => ({
    path,
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
    get: async () => {
      counts.reads += 1
      const has = store.has(path)
      return {
        exists: has,
        data: () => (has ? clone(store.get(path)) : undefined),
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
      let hasWritten = false
      const pendingWrites = new Map<string, unknown>()

      const tx = {
        get: async (ref: FakeDocRef) => {
          if (hasWritten) {
            throw new Error(
              `Firestore transaction violation: tx.get("${ref.path}") called after tx.set()`,
            )
          }
          counts.reads += 1
          const has = store.has(ref.path)
          return {
            exists: has,
            data: () => (has ? clone(store.get(ref.path)) : undefined),
          }
        },
        set: (ref: FakeDocRef, data: unknown) => {
          hasWritten = true
          pendingWrites.set(ref.path, clone(data))
        },
      }

      const result = await updateFn(tx)

      for (const [path, value] of pendingWrites) {
        counts.writes += 1
        store.set(path, value)
      }

      return result
    },
  } as unknown as Firestore

  return {
    db,
    store,
    counts,
    seedChallenge: (challenge: StoredDailyChallenge) => {
      store.set(`${CHALLENGE_COLLECTION}/${challenge.day}`, clone(challenge))
    },
    getRaw: <T,>(path: string): T | undefined => {
      const value = store.get(path)
      return value === undefined ? undefined : clone(value as T)
    },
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
  throw new Error(`Expected DailyDomainError("${expectedCode}"), but promise resolved`)
}

function assertNoLeakInMediaOrThrow(media: DailySafeMedia | null, expectedRoundNumber?: number): void {
  if (media === null) return
  assertNoAnswerLeak(media)
  if (expectedRoundNumber !== undefined) {
    expect(media.roundNumber).toBe(expectedRoundNumber)
  }
  const serialized = JSON.stringify(media)
  expect(serialized).not.toContain('Secret Location')
  expect(serialized).not.toContain('Reveal hint')
  expect(serialized).not.toContain('startPoint')
  expect(serialized).not.toContain('sourceUrl')
}

describe('attempts service', () => {
  beforeEach(() => {
    clearChallengeCacheForTests()
  })

  it('plays a complete 5-round game with exact scoring, stats N=1/S/Q, and zero answer leaks', async () => {
    const fake = createFakeFirestore()
    const challenge = makeChallenge()
    fake.seedChallenge(challenge)

    const uid = 'player-one'
    let nowMs = NOON_MS

    // 1. Initial getDaily creates no attempt and supplies only safe first-round media
    const initial = await handleGetDaily(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      {},
    )
    expect(initial.day).toBe(TEST_DAY)
    expect(initial.resetAtMs).toBe(NEXT_MIDNIGHT_MS)
    expect(initial.revision).toBe(TEST_REVISION)
    expect(initial.status).toBe('not_started')
    expect(initial.currentIndex).toBe(0)
    expect(initial.currentDeadlineMs).toBeNull()
    expect(initial.currentMedia).not.toBeNull()
    assertNoLeakInMediaOrThrow(initial.currentMedia, 1)
    expect(initial.results).toEqual([])
    expect(initial.totalScore).toBe(0)
    expect(initial.stats).toBeNull()
    expect(fake.getRaw(getAttemptDocRef(fake.db, TEST_DAY, uid).path)).toBeUndefined()

    const guesses: readonly (DailyPoint | null)[] = [
      ROUND_POINTS[0], // exact: 1000
      { lat: ROUND_POINTS[1].lat + 0.001, lng: ROUND_POINTS[1].lng }, // ~111m
      { lat: ROUND_POINTS[2].lat, lng: ROUND_POINTS[2].lng + 0.003 }, // ~261m
      null, // timeout_no_pin: 0
      { lat: ROUND_POINTS[4].lat + 0.0001, lng: ROUND_POINTS[4].lng }, // ~11m -> 1000
    ]

    let expectedTotal = 0
    for (let index = 0; index < DAILY_ROUND_COUNT; index += 1) {
      const begin = await handleBeginRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index },
      )
      expect(begin.status).toBe('in_progress')
      expect(begin.index).toBe(index)
      expect(begin.deadlineMs).toBe(nowMs + DAILY_ROUND_DURATION_MS)
      expect(begin.media).not.toBeNull()
      assertNoLeakInMediaOrThrow(begin.media, index + 1)

      // Ensure no future round assets are leaked anywhere in beginRound
      const beginJson = JSON.stringify(begin)
      for (let future = index + 1; future < DAILY_ROUND_COUNT; future += 1) {
        expect(beginJson).not.toContain(`asset-${future}`)
        expect(beginJson).not.toContain(`Secret Location ${future + 1}`)
      }

      nowMs += 15_000
      const pin = guesses[index]
      const expectedScore = scoreRoundGuess(pin, ROUND_POINTS[index])
      expectedTotal += expectedScore.points

      const submit = await handleSubmitRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index,
          operationId: `op-round-${index}-player-one`,
          pin,
        },
      )

      expect(submit.idempotentReplay).toBe(false)
      expect(submit.conflict).toBe(false)
      expect(submit.result?.points).toBe(expectedScore.points)
      expect(submit.result?.distanceMeters).toBe(expectedScore.distanceMeters)
      expect(submit.result?.reason).toBe(pin === null ? 'timeout_no_pin' : 'manual')
      expect(submit.result?.label).toBe(`Secret Location ${index + 1}`)
      expect(submit.result?.media?.roundId).toBe(`round-${index}`)
      expect(submit.result?.media?.assets[`asset-${index}`]?.credit.sourceUrl).toBe(
        `https://example.edu/photo-${index}`,
      )
      expect(submit.totalScore).toBe(expectedTotal)

      if (index < DAILY_ROUND_COUNT - 1) {
        expect(submit.status).toBe('in_progress')
        expect(submit.nextIndex).toBe(index + 1)
        expect(submit.stats).toBeNull()
        assertNoLeakInMediaOrThrow(submit.nextMedia, index + 2)
        const nextJson = JSON.stringify(submit.nextMedia)
        for (let future = index + 2; future < DAILY_ROUND_COUNT; future += 1) {
          expect(nextJson).not.toContain(`asset-${future}`)
          expect(nextJson).not.toContain(`Secret Location ${future + 1}`)
        }
      } else {
        expect(submit.status).toBe('completed')
        expect(submit.nextIndex).toBe(DAILY_ROUND_COUNT)
        expect(submit.nextMedia).toBeNull()
        expect(submit.stats).toEqual({
          count: 1,
          sum: expectedTotal,
          sumSquares: expectedTotal * expectedTotal,
          mean: expectedTotal,
          standardDeviation: 0,
          updatedAtMs: nowMs,
        })
      }

      nowMs += 5_000
    }

    // Completed getDaily returns full results + stats and null currentMedia
    const after = await handleGetDaily(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      {},
    )
    expect(after.status).toBe('completed')
    expect(after.currentMedia).toBeNull()
    expect(after.currentDeadlineMs).toBeNull()
    expect(after.results).toHaveLength(DAILY_ROUND_COUNT)
    expect(after.totalScore).toBe(expectedTotal)
    expect(after.stats?.count).toBe(1)
    expect(after.stats?.sum).toBe(expectedTotal)
    expect(after.stats?.sumSquares).toBe(expectedTotal * expectedTotal)

    // Attempt document has expected retention expiry and Firestore TTL Timestamp
    const storedAttempt = fake.getRaw<StoredAttemptDoc & { expiresAt?: Timestamp }>(
      getAttemptDocRef(fake.db, TEST_DAY, uid).path,
    )
    const expectedExpiresAtMs = NEXT_MIDNIGHT_MS + ATTEMPT_RETENTION_DAYS * 86_400_000
    expect(storedAttempt?.expiresAtMs).toBe(expectedExpiresAtMs)
    expect(storedAttempt?.expiresAt).toBeInstanceOf(Timestamp)
    expect(storedAttempt?.expiresAt?.toMillis()).toBe(expectedExpiresAtMs)

    // beginRound on completed attempt throws attempt_completed
    await expectDomainError(
      handleBeginRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
      ),
      'attempt_completed',
    )
  })

  it('handles idempotent beginRound and returns the exact original deadline', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const uid = 'idem-begin-user'

    const first = await handleBeginRound(
      { db: fake.db, uid, nowMs: NOON_MS, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    const writesAfterFirst = fake.counts.writes

    const second = await handleBeginRound(
      { db: fake.db, uid, nowMs: NOON_MS + 35_000, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )

    expect(second.deadlineMs).toBe(first.deadlineMs)
    expect(second.index).toBe(0)
    expect(fake.counts.writes).toBe(writesAfterFirst)
  })

  it('handles idempotent submitRound replay on non-final and final rounds without double-counting stats', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const uid = 'idem-submit-user'
    let nowMs = NOON_MS

    for (let i = 0; i < DAILY_ROUND_COUNT - 1; i += 1) {
      await handleBeginRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      nowMs += 5_000
      const opId = `op-round-${i}-idem`
      const first = await handleSubmitRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i, operationId: opId, pin: ROUND_POINTS[i] },
      )
      const replay = await handleSubmitRound(
        { db: fake.db, uid, nowMs: nowMs + 1_000, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i, operationId: opId, pin: ROUND_POINTS[i] },
      )
      expect(replay.idempotentReplay).toBe(true)
      expect(replay.conflict).toBe(false)
      expect(replay.result).toEqual(first.result)
      expect(replay.nextIndex).toBe(i + 1)
    }

    // Final round
    await handleBeginRound(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 4 },
    )
    nowMs += 5_000
    const finalOpId = 'op-round-4-final-idem'
    const finalFirst = await handleSubmitRound(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 4, operationId: finalOpId, pin: ROUND_POINTS[4] },
    )
    const writesAfterFinal = fake.counts.writes

    const finalReplay = await handleSubmitRound(
      { db: fake.db, uid, nowMs: nowMs + 2_000, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 4, operationId: finalOpId, pin: ROUND_POINTS[4] },
    )

    expect(finalReplay.idempotentReplay).toBe(true)
    expect(finalReplay.conflict).toBe(false)
    expect(finalReplay.status).toBe('completed')
    expect(finalReplay.totalScore).toBe(5000)
    expect(finalReplay.stats).toEqual(finalFirst.stats)
    expect(finalReplay.stats?.count).toBe(1)
    expect(fake.counts.writes).toBe(writesAfterFinal)

    const stats = await readStatsSummary(fake.db, TEST_DAY)
    expect(stats?.count).toBe(1)
    expect(stats?.sum).toBe(5000)
  })

  it('returns stored receipt for post-midnight retry of an accepted final operation without mutating stats', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge(TEST_DAY, TEST_REVISION))
    const nextDay = getPacificDateKey(NEXT_MIDNIGHT_MS + 1_000)
    fake.seedChallenge(makeChallenge(nextDay, 'rev-next-day'))

    const uid = 'midnight-retry-user'
    let nowMs = NEXT_MIDNIGHT_MS - 300_000
    const finalOpId = 'op-final-before-midnight'

    for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
      await handleBeginRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      nowMs += 5_000
      await handleSubmitRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: i,
          operationId: i === 4 ? finalOpId : `op-pre-midnight-${i}`,
          pin: ROUND_POINTS[i],
        },
      )
    }

    const writesBeforeRetry = fake.counts.writes
    const afterMidnightMs = NEXT_MIDNIGHT_MS + 15_000

    const receipt = await handleSubmitRound(
      { db: fake.db, uid, nowMs: afterMidnightMs, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 4,
        operationId: finalOpId,
        pin: ROUND_POINTS[4],
      },
    )

    expect(receipt.idempotentReplay).toBe(true)
    expect(receipt.conflict).toBe(false)
    expect(receipt.day).toBe(TEST_DAY)
    expect(receipt.status).toBe('completed')
    expect(receipt.acceptedOperationId).toBe(finalOpId)
    expect(receipt.totalScore).toBe(5000)
    expect(receipt.stats?.count).toBe(1)
    expect(receipt.nextMedia).toBeNull()
    expect(fake.counts.writes).toBe(writesBeforeRetry)

    // New operation for yesterday after midnight is rejected as stale_day
    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid, nowMs: afterMidnightMs, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: 4,
          operationId: 'op-brand-new-after-midnight',
          pin: ROUND_POINTS[4],
        },
      ),
      'stale_day',
    )

    // beginRound for yesterday after midnight is rejected as stale_day
    await expectDomainError(
      handleBeginRound(
        { db: fake.db, uid, nowMs: afterMidnightMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
      ),
      'stale_day',
    )

    // Out-of-window days (future and 2+ days ago) are rejected with 0 Firestore reads/writes
    const readsBeforeOow = fake.counts.reads
    const writesBeforeOow = fake.counts.writes

    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid, nowMs: afterMidnightMs, projectId: PROJECT_ID },
        {
          day: '2026-06-17',
          revision: TEST_REVISION,
          index: 0,
          operationId: 'op-future-day-rejected',
          pin: ROUND_POINTS[0],
        },
      ),
      'stale_day',
    )

    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid, nowMs: afterMidnightMs, projectId: PROJECT_ID },
        {
          day: '2026-06-14',
          revision: TEST_REVISION,
          index: 0,
          operationId: 'op-old-day-rejected',
          pin: ROUND_POINTS[0],
        },
      ),
      'stale_day',
    )

    expect(fake.counts.reads).toBe(readsBeforeOow)
    expect(fake.counts.writes).toBe(writesBeforeOow)
  })

  it('returns conflict: true on conflicting submitRound without modifying stats', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const uid = 'conflict-user'
    let nowMs = NOON_MS

    await handleBeginRound(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    const first = await handleSubmitRound(
      { db: fake.db, uid, nowMs: nowMs + 5_000, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 0,
        operationId: 'op-accepted-round-0',
        pin: ROUND_POINTS[0],
      },
    )

    const writesBeforeConflict = fake.counts.writes
    const conflict = await handleSubmitRound(
      { db: fake.db, uid, nowMs: nowMs + 6_000, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 0,
        operationId: 'op-different-round-0',
        pin: null,
      },
    )

    expect(conflict.conflict).toBe(true)
    expect(conflict.idempotentReplay).toBe(false)
    expect(conflict.acceptedOperationId).toBe('op-accepted-round-0')
    expect(conflict.result).toEqual(first.result)
    expect(conflict.totalScore).toBe(1000)
    expect(conflict.nextIndex).toBe(1)
    expect(fake.counts.writes).toBe(writesBeforeConflict)

    // Finish the game and send a conflicting submission on round 4
    nowMs += 10_000
    for (let i = 1; i < DAILY_ROUND_COUNT; i += 1) {
      await handleBeginRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      await handleSubmitRound(
        { db: fake.db, uid, nowMs: nowMs + 2_000, projectId: PROJECT_ID },
        {
          day: TEST_DAY,
          revision: TEST_REVISION,
          index: i,
          operationId: `op-finish-round-${i}`,
          pin: ROUND_POINTS[i],
        },
      )
      nowMs += 5_000
    }

    const finalConflict = await handleSubmitRound(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 4,
        operationId: 'op-conflicting-final',
        pin: null,
      },
    )
    expect(finalConflict.conflict).toBe(true)
    expect(finalConflict.idempotentReplay).toBe(false)
    expect(finalConflict.stats?.count).toBe(1)
    expect(finalConflict.totalScore).toBe(5000)
  })

  it('rejects out-of-order rounds, stale revisions, missing challenges, and out-of-bounds pins', async () => {
    const fake = createFakeFirestore()

    // Missing challenge (also populates the short-lived negative cache)
    await expectDomainError(
      handleGetDaily({ db: fake.db, uid: 'u1', nowMs: NOON_MS, projectId: PROJECT_ID }, {}),
      'challenge_missing',
    )

    fake.seedChallenge(makeChallenge())
    clearChallengeCacheForTests()

    // Stale revision
    await expectDomainError(
      handleBeginRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: 'rev-wrong', index: 0 },
      ),
      'stale_revision',
    )
    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: 'rev-wrong', index: 0, operationId: 'op-stale-rev', pin: null },
      ),
      'stale_revision',
    )

    // Out-of-order begin (starting at index 1 with no attempt)
    await expectDomainError(
      handleBeginRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 1 },
      ),
      'round_out_of_order',
    )

    // Out-of-order submit (before any beginRound)
    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0, operationId: 'op-no-begin', pin: ROUND_POINTS[0] },
      ),
      'round_out_of_order',
    )

    // Start round 0, then try to begin or submit round 2
    await handleBeginRound(
      { db: fake.db, uid: 'u1', nowMs: NOON_MS, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    await expectDomainError(
      handleBeginRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS + 1_000, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 2 },
      ),
      'round_out_of_order',
    )
    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS + 1_000, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 2, operationId: 'op-skip-ahead', pin: ROUND_POINTS[2] },
      ),
      'round_out_of_order',
    )

    // Out-of-bounds pin
    await expectDomainError(
      handleSubmitRound(
        { db: fake.db, uid: 'u1', nowMs: NOON_MS + 1_000, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: 0, operationId: 'op-oob-pin', pin: { lat: 37.0, lng: -122.0 } },
      ),
      'invalid_argument',
    )
  })

  it('enforces grace period: +3s with pin is timeout_with_pin; +6s is timeout_no_pin with 0 points', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const uid = 'grace-user'

    // Round 0: submitted +3s past deadline with exact pin -> timeout_with_pin, 1000 points
    const begin0 = await handleBeginRound(
      { db: fake.db, uid, nowMs: NOON_MS, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    const submit0 = await handleSubmitRound(
      { db: fake.db, uid, nowMs: begin0.deadlineMs! + 3_000, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 0,
        operationId: 'op-grace-plus-3s',
        pin: ROUND_POINTS[0],
      },
    )
    expect(submit0.result?.reason).toBe('timeout_with_pin')
    expect(submit0.result?.points).toBe(1000)
    expect(submit0.result?.guessPoint).toEqual(ROUND_POINTS[0])

    // Round 1: submitted +6s past deadline (past 5s grace) -> timeout_no_pin, 0 points
    const begin1 = await handleBeginRound(
      { db: fake.db, uid, nowMs: begin0.deadlineMs! + 4_000, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 1 },
    )
    const submit1 = await handleSubmitRound(
      { db: fake.db, uid, nowMs: begin1.deadlineMs! + TIMEOUT_GRACE_MS + 1_000, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 1,
        operationId: 'op-grace-plus-6s',
        pin: ROUND_POINTS[1],
      },
    )
    expect(submit1.result?.reason).toBe('timeout_no_pin')
    expect(submit1.result?.points).toBe(0)
    expect(submit1.result?.guessPoint).toBeNull()
    expect(submit1.result?.distanceMeters).toBeNull()
    expect(submit1.totalScore).toBe(1000)
  })

  it('caps round deadline at Pacific midnight for late starts', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const lateStartMs = NEXT_MIDNIGHT_MS - 30_000

    const begin = await handleBeginRound(
      { db: fake.db, uid: 'late-user', nowMs: lateStartMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    expect(begin.deadlineMs).toBe(NEXT_MIDNIGHT_MS)
  })

  it('auto-finalizes a missed expired round cleanly in getDaily, including the final round', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const uid = 'refresh-timeout-user'
    let nowMs = NOON_MS

    // Play rounds 0..3 normally
    for (let i = 0; i < DAILY_ROUND_COUNT - 1; i += 1) {
      await handleBeginRound(
        { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i },
      )
      await handleSubmitRound(
        { db: fake.db, uid, nowMs: nowMs + 1_000, projectId: PROJECT_ID },
        { day: TEST_DAY, revision: TEST_REVISION, index: i, operationId: `op-auto-r-${i}`, pin: ROUND_POINTS[i] },
      )
      nowMs += 2_000
    }

    // Start round 4, then call getDaily after deadline + grace period
    const begin4 = await handleBeginRound(
      { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 4 },
    )
    const afterGraceMs = begin4.deadlineMs! + TIMEOUT_GRACE_MS + 10_000

    const reconciled = await handleGetDaily(
      { db: fake.db, uid, nowMs: afterGraceMs, projectId: PROJECT_ID },
      {},
    )
    expect(reconciled.status).toBe('completed')
    expect(reconciled.results).toHaveLength(DAILY_ROUND_COUNT)
    expect(reconciled.results[4].reason).toBe('timeout_no_pin')
    expect(reconciled.results[4].points).toBe(0)
    expect(reconciled.totalScore).toBe(4000)
    expect(reconciled.currentMedia).toBeNull()
    expect(reconciled.stats?.count).toBe(1)
    expect(reconciled.stats?.sum).toBe(4000)
  })

  it('aggregates two distinct UIDs into exact N=2, mean, and population standard deviation', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())

    const finishPlayer = async (uid: string, scoreAllExact: boolean) => {
      let nowMs = NOON_MS
      for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
        await handleBeginRound(
          { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
          { day: TEST_DAY, revision: TEST_REVISION, index: i },
        )
        nowMs += 1_000
        await handleSubmitRound(
          { db: fake.db, uid, nowMs, projectId: PROJECT_ID },
          {
            day: TEST_DAY,
            revision: TEST_REVISION,
            index: i,
            operationId: `op-${uid}-round-${i}`,
            pin: scoreAllExact ? ROUND_POINTS[i] : null,
          },
        )
        nowMs += 1_000
      }
    }

    await finishPlayer('player-perfect', true) // 5000
    await finishPlayer('player-zero', false) // 0

    const stats = await readStatsSummary(fake.db, TEST_DAY)
    expect(stats).not.toBeNull()
    expect(stats!.count).toBe(2)
    expect(stats!.sum).toBe(5000)
    expect(stats!.sumSquares).toBe(25_000_000)
    expect(stats!.mean).toBe(2500)
    expect(stats!.standardDeviation).toBe(2500)

    const rawStats = fake.getRaw(getStatsDocRef(fake.db, TEST_DAY).path)
    expect(rawStats).toMatchObject({
      count: 2,
      sum: 5000,
      sumSquares: 25_000_000,
    })
  })

  it('omits credit.sourceUrl from guessing-phase media and retains it on post-guess result.media', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())
    const uid = 'source-url-guard-user'

    const begin0 = await handleBeginRound(
      { db: fake.db, uid, nowMs: NOON_MS, projectId: PROJECT_ID },
      { day: TEST_DAY, revision: TEST_REVISION, index: 0 },
    )
    expect(begin0.media?.assets['asset-0']?.credit).not.toHaveProperty('sourceUrl')
    assertNoLeakInMediaOrThrow(begin0.media, 1)

    const current0 = await handleGetDaily(
      { db: fake.db, uid, nowMs: NOON_MS + 1_000, projectId: PROJECT_ID },
      { day: TEST_DAY },
    )
    expect(current0.currentMedia?.assets['asset-0']?.credit).not.toHaveProperty('sourceUrl')
    assertNoLeakInMediaOrThrow(current0.currentMedia, 1)

    const submit0 = await handleSubmitRound(
      { db: fake.db, uid, nowMs: NOON_MS + 5_000, projectId: PROJECT_ID },
      {
        day: TEST_DAY,
        revision: TEST_REVISION,
        index: 0,
        operationId: 'op-source-url-round-0',
        pin: ROUND_POINTS[0],
      },
    )
    // Guessing-phase nextMedia for round 1 must omit credit.sourceUrl
    expect(submit0.nextMedia?.assets['asset-1']?.credit).not.toHaveProperty('sourceUrl')
    assertNoLeakInMediaOrThrow(submit0.nextMedia, 2)

    // Post-guess result.media for round 0 must retain credit.sourceUrl for Recap attribution
    expect(submit0.result?.media?.assets['asset-0']?.credit.sourceUrl).toBe(
      'https://example.edu/photo-0',
    )
  })

  it('rejects handleGetDaily with a stale or mismatched day as stale_day', async () => {
    const fake = createFakeFirestore()
    fake.seedChallenge(makeChallenge())

    const error = await expectDomainError(
      handleGetDaily(
        { db: fake.db, uid: 'stale-get-user', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: '2026-06-14' },
      ),
      'stale_day',
    )
    expect(error.details.day).toBe(TEST_DAY)
    expect(error.details.resetAtMs).toBe(NEXT_MIDNIGHT_MS)

    // Future mismatched day is also rejected
    await expectDomainError(
      handleGetDaily(
        { db: fake.db, uid: 'future-get-user', nowMs: NOON_MS, projectId: PROJECT_ID },
        { day: '2026-06-16' },
      ),
      'stale_day',
    )
  })
})
