import { describe, expect, it, vi } from 'vitest'
import {
  getNextPacificMidnightMs,
  getPacificDateKey,
  STATS_CACHE_TTL_MS,
  type DailyRoundResult,
  type DailyStatsSummary,
} from '../../shared/daily'
import type { Catalog, PhotoRound } from '../contracts'
import {
  cacheStatsIfPresent,
  canStartBeginRound,
  clearPendingOperation,
  computeBackoffDelayMs,
  computeStatsExpiryMs,
  createFixtureDailyClient,
  createOperationId,
  createSingleFlight,
  DailyClientError,
  getFirebaseDailyEnvConfig,
  isTransientError,
  loadPendingOperation,
  loadPendingPin,
  loadPersonalResults,
  loadStatsSnapshot,
  mapFirebaseError,
  resolveCompletedMetadata,
  retryWithBackoff,
  savePendingOperation,
  savePendingPin,
  savePersonalResults,
  saveStatsSnapshot,
  selectDeterministicFixtureOrder,
  shouldResetActiveRoundOnSync,
  type StorageLike,
} from './index'

function makeMemoryStorage(): StorageLike {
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
    key: (index) => Array.from(map.keys())[index] ?? null,
  }
}

function makeFixtureCatalog(roundCount = 7): Catalog {
  const assets: Catalog['assets'] = {
    'cover-1': {
      id: 'cover-1',
      url: '/media/cover.jpg',
      kind: 'cover',
      width: 1200,
      height: 800,
      alt: 'Cover image',
      credit: {
        sourceUrl: 'https://example.com/cover',
        creator: 'Tester',
        license: 'CC0',
        edits: 'None',
        verifiedAt: '2026-12-29',
      },
    },
  }
  const rounds: PhotoRound[] = []
  for (let i = 1; i <= roundCount; i += 1) {
    const assetId = `asset-${i}`
    assets[assetId] = {
      id: assetId,
      url: `/media/round-${i}.jpg`,
      kind: 'photo',
      width: 960,
      height: 720,
      alt: `Scene ${i}`,
      credit: {
        sourceUrl: `https://example.com/${i}`,
        creator: 'Tester',
        license: 'CC0',
        edits: 'None',
        verifiedAt: '2026-12-29',
      },
    }
    rounds.push({
      kind: 'photo',
      id: `round-${i}`,
      label: `Secret Landmark ${i}`,
      revealNote: `Secret note ${i}`,
      assetId,
      camera: {
        lat: 38.535 + i * 0.001,
        lng: -121.755 + i * 0.001,
      },
    })
  }
  return {
    schemaVersion: 1,
    profile: 'fixture',
    revision: 'fixture-v1',
    mapRevision: 'osm-v1',
    bounds: {
      south: 38.526,
      west: -121.772,
      north: 38.548,
      east: -121.734,
    },
    homepageCoverAssetId: 'cover-1',
    assets,
    rounds,
  }
}

function makeSampleResult(roundId = 'round-1', points = 950): DailyRoundResult {
  return {
    roundId,
    roundNumber: 1,
    label: 'Memorial Union',
    kind: 'photo',
    startPoint: { lat: 38.5422, lng: -121.7495 },
    guessPoint: { lat: 38.5424, lng: -121.7497 },
    distanceMeters: 70,
    points,
    reason: 'manual',
  }
}

function makeSampleStats(count = 42, mean = 3200): DailyStatsSummary {
  return {
    count,
    sum: count * mean,
    sumSquares: count * (mean * mean + 400 * 400),
    mean,
    standardDeviation: 400,
    updatedAtMs: Date.parse('2026-12-29T20:00:00Z'),
  }
}

describe('daily cache scoping and TTL', () => {
  it('scopes completed personal results by (projectId, uid, day, revision) and expires at resetAtMs', () => {
    const storage = makeMemoryStorage()
    const baseMs = Date.parse('2026-12-29T20:00:00Z')
    const resetAtMs = getNextPacificMidnightMs(baseMs)
    const day = getPacificDateKey(baseMs)

    savePersonalResults(storage, {
      projectId: 'proj-a',
      uid: 'uid-1',
      day,
      revision: 'rev-1',
      status: 'completed',
      totalRounds: 5,
      results: [makeSampleResult()],
      totalScore: 950,
      resetAtMs,
      cachedAtMs: baseMs,
    })

    // Exact match returns cached entry before reset.
    expect(
      loadPersonalResults(storage, {
        projectId: 'proj-a',
        uid: 'uid-1',
        day,
        revision: 'rev-1',
        nowMs: resetAtMs - 1,
      })?.totalScore,
    ).toBe(950)

    // Changing any scope field misses.
    expect(
      loadPersonalResults(storage, {
        projectId: 'proj-b',
        uid: 'uid-1',
        day,
        revision: 'rev-1',
        nowMs: baseMs + 1000,
      }),
    ).toBeNull()
    expect(
      loadPersonalResults(storage, {
        projectId: 'proj-a',
        uid: 'uid-2',
        day,
        revision: 'rev-1',
        nowMs: baseMs + 1000,
      }),
    ).toBeNull()
    expect(
      loadPersonalResults(storage, {
        projectId: 'proj-a',
        uid: 'uid-1',
        day: '2026-12-30',
        revision: 'rev-1',
        nowMs: baseMs + 1000,
      }),
    ).toBeNull()
    expect(
      loadPersonalResults(storage, {
        projectId: 'proj-a',
        uid: 'uid-1',
        day,
        revision: 'rev-2',
        nowMs: baseMs + 1000,
      }),
    ).toBeNull()

    // At or after resetAtMs, entry expires and is cleared.
    expect(
      loadPersonalResults(storage, {
        projectId: 'proj-a',
        uid: 'uid-1',
        day,
        revision: 'rev-1',
        nowMs: resetAtMs,
      }),
    ).toBeNull()
  })

  it('caps aggregate stats TTL at 5 minutes AND Pacific midnight, returning stale fallback after expiry', () => {
    const storage = makeMemoryStorage()
    const stats = makeSampleStats()

    // Mid-day: TTL is fetchedAtMs + 5 minutes.
    const midday = Date.parse('2026-12-29T20:00:00Z')
    const middayReset = getNextPacificMidnightMs(midday)
    expect(computeStatsExpiryMs(midday, middayReset)).toBe(
      midday + STATS_CACHE_TTL_MS,
    )

    saveStatsSnapshot(storage, {
      projectId: 'proj-a',
      day: '2026-12-29',
      revision: 'rev-1',
      stats,
      fetchedAtMs: midday,
      resetAtMs: middayReset,
    })

    // Inside TTL -> fresh (stale: false).
    const inside = loadStatsSnapshot(storage, {
      projectId: 'proj-a',
      day: '2026-12-29',
      revision: 'rev-1',
      nowMs: midday + STATS_CACHE_TTL_MS - 1,
    })
    expect(inside?.stale).toBe(false)
    expect(inside?.snapshot.stats?.count).toBe(42)

    // At/after TTL -> returns snapshot with stale: true (for fallback display on failure).
    const expired = loadStatsSnapshot(storage, {
      projectId: 'proj-a',
      day: '2026-12-29',
      revision: 'rev-1',
      nowMs: midday + STATS_CACHE_TTL_MS,
    })
    expect(expired?.stale).toBe(true)
    expect(expired?.snapshot.fetchedAtMs).toBe(midday)
    expect(expired?.snapshot.stats?.mean).toBe(3200)

    // 2 minutes before midnight: TTL MUST be capped at resetAtMs, not +5 min!
    const nearMidnight = middayReset - 2 * 60_000
    expect(computeStatsExpiryMs(nearMidnight, middayReset)).toBe(middayReset)

    saveStatsSnapshot(storage, {
      projectId: 'proj-a',
      day: '2026-12-29',
      revision: 'rev-1',
      stats,
      fetchedAtMs: nearMidnight,
      resetAtMs: middayReset,
    })

    expect(
      loadStatsSnapshot(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        nowMs: middayReset - 1,
      })?.stale,
    ).toBe(false)
    expect(
      loadStatsSnapshot(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        nowMs: middayReset,
      })?.stale,
    ).toBe(true)
  })

  it('persists and clears pending operations and pending pins safely (including null storage)', () => {
    const storage = makeMemoryStorage()
    const opScope = {
      projectId: 'proj-a',
      uid: 'uid-1',
      day: '2026-12-29',
      revision: 'rev-1',
      index: 2,
    }
    const opId = createOperationId('sub')
    savePendingOperation(storage, {
      ...opScope,
      operationId: opId,
      pin: { lat: 38.54, lng: -121.75 },
      createdAtMs: 12345,
      attempts: 1,
    })
    expect(loadPendingOperation(storage, opScope)?.operationId).toBe(opId)
    expect(
      loadPendingOperation(storage, { ...opScope, index: 3 }),
    ).toBeNull()

    savePendingPin(storage, {
      ...opScope,
      pin: { lat: 38.541, lng: -121.749 },
      updatedAtMs: 12346,
    })
    expect(loadPendingPin(storage, opScope)?.pin).toEqual({
      lat: 38.541,
      lng: -121.749,
    })

    clearPendingOperation(storage, opScope)
    expect(loadPendingOperation(storage, opScope)).toBeNull()

    // Null storage never throws.
    expect(savePersonalResults(null, {
      projectId: 'p',
      uid: 'u',
      day: '2026-12-29',
      revision: 'r',
      status: 'completed',
      totalRounds: 5,
      results: [],
      totalScore: 0,
      resetAtMs: 9999999999999,
      cachedAtMs: 1,
    })).toBe(false)
    expect(loadStatsSnapshot(null, {
      projectId: 'p',
      day: '2026-12-29',
      revision: 'r',
      nowMs: 1,
    })).toBeNull()
  })
})

describe('retryWithBackoff and createSingleFlight', () => {
  it('retries transient errors with capped exponential backoff reusing the exact operationId and payload', async () => {
    const operationId = createOperationId('retry')
    const sentPayloads: Array<{ operationId: string; lat: number }> = []
    const delays: number[] = []

    const result = await retryWithBackoff(
      async (attempt) => {
        sentPayloads.push({ operationId, lat: 38.542 })
        if (attempt < 3) {
          throw new DailyClientError('internal', 'temporary failure', {
            retryable: true,
          })
        }
        return { acceptedOperationId: operationId, attempt }
      },
      {
        maxAttempts: 4,
        baseDelayMs: 100,
        maxDelayMs: 250,
        jitterRatio: 0,
        sleep: async (ms) => {
          delays.push(ms)
        },
      },
    )

    expect(result).toEqual({ acceptedOperationId: operationId, attempt: 3 })
    expect(sentPayloads).toHaveLength(3)
    expect(sentPayloads.every((p) => p.operationId === operationId)).toBe(true)
    expect(delays).toEqual([100, 200])

    expect(
      computeBackoffDelayMs(5, {
        baseDelayMs: 100,
        maxDelayMs: 250,
        jitterRatio: 0,
        random: () => 0.5,
      }),
    ).toBe(250)
  })

  it('does not retry non-retryable domain errors', async () => {
    let calls = 0
    await expect(
      retryWithBackoff(
        async () => {
          calls += 1
          throw new DailyClientError('stale_day', 'old day', {
            retryable: false,
          })
        },
        {
          maxAttempts: 4,
          sleep: async () => {},
        },
      ),
    ).rejects.toThrow(/old day/)
    expect(calls).toBe(1)
    expect(
      isTransientError(
        new DailyClientError('round_out_of_order', 'nope', { retryable: false }),
      ),
    ).toBe(false)
    expect(isTransientError({ code: 'functions/unavailable' })).toBe(true)
  })

  it('does not treat resource-exhausted or rate_limited errors as transient/retryable', async () => {
    expect(isTransientError({ code: 'resource-exhausted' })).toBe(false)
    expect(isTransientError({ code: 'functions/resource-exhausted' })).toBe(false)
    expect(
      isTransientError(
        new DailyClientError('rate_limited', 'Too many requests', {
          retryable: true,
        }),
      ),
    ).toBe(false)

    const mappedRateLimit = mapFirebaseError({
      code: 'functions/resource-exhausted',
      message: 'Rate limit exceeded',
    })
    let calls = 0
    await expect(
      retryWithBackoff(
        async () => {
          calls += 1
          throw mappedRateLimit
        },
        {
          maxAttempts: 4,
          sleep: async () => {},
        },
      ),
    ).rejects.toThrow(/Rate limit exceeded/)
    expect(calls).toBe(1)
  })

  it('gates emulator mode and App Check debug token on import.meta.env.DEV', () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', 'true')
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'prod-project')
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'prod-api-key')
    vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', 'prod-project.firebaseapp.com')
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123:web:abc')
    vi.stubEnv('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', 'secret-debug-token')
    try {
      const cfg = getFirebaseDailyEnvConfig()
      expect(cfg).not.toBeNull()
      expect(cfg?.useEmulators).toBe(false)
      expect(cfg?.appCheckDebugToken).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('collapses concurrent requests into a single in-flight call and clears after settle', async () => {
    const sf = createSingleFlight()
    let invocations = 0

    const factory = vi.fn(async () => {
      invocations += 1
      await Promise.resolve()
      return { value: invocations }
    })

    const [a, b, c] = await Promise.all([
      sf.run('getDaily', factory),
      sf.run('getDaily', factory),
      sf.run('getDaily', factory),
    ])
    expect(invocations).toBe(1)
    expect(a).toEqual({ value: 1 })
    expect(b).toEqual({ value: 1 })
    expect(c).toEqual({ value: 1 })
    expect(sf.inFlightCount()).toBe(0)

    // After settle, next call executes freshly.
    const next = await sf.run('getDaily', factory)
    expect(next).toEqual({ value: 2 })
    expect(invocations).toBe(2)

    // Rejections are not cached either.
    let failCount = 0
    await expect(
      sf.run('flaky', async () => {
        failCount += 1
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    const recovered = await sf.run('flaky', async () => {
      failCount += 1
      return 'ok'
    })
    expect(recovered).toBe('ok')
    expect(failCount).toBe(2)
  })
})

describe('fixture daily client', () => {
  it('selects the exact same 5 distinct rounds in the same order for a Pacific date', () => {
    const catalog = makeFixtureCatalog(7)
    const dayA1 = selectDeterministicFixtureOrder(catalog.rounds, '2026-12-29', catalog.revision)
    const dayA2 = selectDeterministicFixtureOrder(catalog.rounds, '2026-12-29', catalog.revision)
    const dayB = selectDeterministicFixtureOrder(catalog.rounds, '2026-12-30', catalog.revision)

    expect(dayA1).toEqual(dayA2)
    expect(dayA1).toHaveLength(5)
    expect(new Set(dayA1).size).toBe(5)
    expect(dayB).toHaveLength(5)
    expect(dayB).not.toEqual(dayA1)
  })

  it('persists attempt across reloads, strips answers from safe media, replays operationId idempotently, and returns null stats', async () => {
    const storage = makeMemoryStorage()
    const catalog = makeFixtureCatalog(7)
    let nowMs = Date.parse('2026-12-29T20:00:00Z')

    const client1 = createFixtureDailyClient(catalog, {
      storage,
      nowFn: () => nowMs,
      uid: 'browser-uid-1',
    })

    const daily = await client1.getDaily()
    expect(daily.status).toBe('not_started')
    expect(daily.totalRounds).toBe(5)
    expect(daily.stats).toBeNull()
    expect(daily.currentMedia).not.toBeNull()

    // Safe media must NOT expose camera, label, or revealNote.
    const serialized = JSON.stringify(daily.currentMedia)
    expect(serialized).not.toContain('Secret Landmark')
    expect(serialized).not.toContain('Secret note')
    expect(serialized).not.toContain('"camera"')

    const started = await client1.beginRound({
      day: daily.day,
      revision: daily.revision,
      index: 0,
    })
    const originalDeadline = started.deadlineMs!
    expect(originalDeadline).toBe(nowMs + 120_000)

    // Repeated beginRound returns original deadline.
    nowMs += 10_000
    const repeatedBegin = await client1.beginRound({
      day: daily.day,
      revision: daily.revision,
      index: 0,
    })
    expect(repeatedBegin.deadlineMs).toBe(originalDeadline)

    // Simulate page refresh with a brand-new client instance over same storage.
    const client2 = createFixtureDailyClient(catalog, {
      storage,
      nowFn: () => nowMs,
      uid: 'browser-uid-1',
    })
    const resumed = await client2.getDaily()
    expect(resumed.status).toBe('in_progress')
    expect(resumed.currentIndex).toBe(0)
    expect(resumed.currentDeadlineMs).toBe(originalDeadline)
    expect(resumed.currentMedia?.roundId).toBe(daily.currentMedia?.roundId)

    // Submit round 1 with fixed operationId.
    const opId = createOperationId('r1')
    const submitted = await client2.submitRound({
      day: daily.day,
      revision: daily.revision,
      index: 0,
      operationId: opId,
      pin: { lat: 38.54, lng: -121.75 },
    })
    expect(submitted.idempotentReplay).toBe(false)
    expect(submitted.results).toHaveLength(1)
    expect(submitted.nextIndex).toBe(1)
    expect(submitted.stats).toBeNull()

    // Retrying exact same operationId returns stored receipt idempotently.
    const replayed = await client2.submitRound({
      day: daily.day,
      revision: daily.revision,
      index: 0,
      operationId: opId,
      pin: { lat: 38.54, lng: -121.75 },
    })
    expect(replayed.idempotentReplay).toBe(true)
    expect(replayed.result).toEqual(submitted.result)
    expect(replayed.results).toHaveLength(1)

    // Out-of-bounds pin rejected.
    await expect(
      client2.submitRound({
        day: daily.day,
        revision: daily.revision,
        index: 1,
        operationId: createOperationId('badpin'),
        pin: { lat: 0, lng: 0 },
      }),
    ).rejects.toThrow(/bounds/i)

    // Complete remaining rounds.
    let lastOpId = ''
    for (let i = 1; i < 5; i += 1) {
      await client2.beginRound({
        day: daily.day,
        revision: daily.revision,
        index: i,
      })
      lastOpId = createOperationId(`r${i + 1}`)
      const res = await client2.submitRound({
        day: daily.day,
        revision: daily.revision,
        index: i,
        operationId: lastOpId,
        pin: { lat: 38.538, lng: -121.75 },
      })
      if (i === 4) {
        expect(res.status).toBe('completed')
        expect(res.results).toHaveLength(5)
        expect(res.stats).toBeNull()
      }
    }

    // Retrying the final completed operation AFTER midnight still returns its receipt!
    nowMs = daily.resetAtMs + 60_000
    const postMidnightReplay = await client2.submitRound({
      day: daily.day,
      revision: daily.revision,
      index: 4,
      operationId: lastOpId,
      pin: { lat: 38.538, lng: -121.75 },
    })
    expect(postMidnightReplay.idempotentReplay).toBe(true)
    expect(postMidnightReplay.status).toBe('completed')
    expect(postMidnightReplay.day).toBe(daily.day)
  })

  it('throws attempt_completed/attempt_expired on beginRound and round_out_of_order on submitRound before beginRound', async () => {
    const storage = makeMemoryStorage()
    const catalog = makeFixtureCatalog(1)
    let nowMs = Date.parse('2026-12-29T20:00:00Z')

    const client = createFixtureDailyClient(catalog, {
      storage,
      nowFn: () => nowMs,
      uid: 'uid-parity',
    })

    const daily = await client.getDaily()

    // Submitting before beginRound MUST throw round_out_of_order (no fabricated deadline).
    await expect(
      client.submitRound({
        day: daily.day,
        revision: daily.revision,
        index: 0,
        operationId: createOperationId('early'),
        pin: { lat: 38.54, lng: -121.75 },
      }),
    ).rejects.toMatchObject({ code: 'round_out_of_order' })

    // Complete the 1-round daily properly.
    await client.beginRound({ day: daily.day, revision: daily.revision, index: 0 })
    const done = await client.submitRound({
      day: daily.day,
      revision: daily.revision,
      index: 0,
      operationId: createOperationId('done'),
      pin: { lat: 38.54, lng: -121.75 },
    })
    expect(done.status).toBe('completed')

    // Calling beginRound on a completed attempt throws attempt_completed.
    await expect(
      client.beginRound({ day: daily.day, revision: daily.revision, index: 0 }),
    ).rejects.toMatchObject({ code: 'attempt_completed' })

    // Calling beginRound on an expired attempt throws attempt_expired.
    const expiringStorage = makeMemoryStorage()
    const expiringClient = createFixtureDailyClient(catalog, {
      storage: expiringStorage,
      nowFn: () => nowMs,
      uid: 'uid-expired',
    })
    const day2 = await expiringClient.getDaily()
    await expiringClient.beginRound({ day: day2.day, revision: day2.revision, index: 0 })
    nowMs = day2.resetAtMs - 1_000
    // Still same Pacific day, force expired status check via rollover boundary.
    const expiredStorage = makeMemoryStorage()
    const expiredDay = getPacificDateKey(nowMs)
    const expKey = `aggieguessr:daily:v1:fixture-attempt:fixture-local:uid-exp2:${encodeURIComponent(expiredDay)}`
    expiredStorage.setItem(
      expKey,
      JSON.stringify({
        day: expiredDay,
        revision: catalog.revision,
        roundIds: [catalog.rounds[0]!.id],
        status: 'expired',
        currentIndex: 0,
        currentDeadlineMs: null,
        deadlinesByIndex: {},
        results: [],
        acceptedOps: {},
        resetAtMs: day2.resetAtMs,
      }),
    )
    const expClient2 = createFixtureDailyClient(catalog, {
      storage: expiredStorage,
      nowFn: () => nowMs,
      uid: 'uid-exp2',
    })
    await expect(
      expClient2.beginRound({ day: expiredDay, revision: catalog.revision, index: 0 }),
    ).rejects.toMatchObject({ code: 'attempt_expired' })
  })
})

describe('firebase helpers and round sync guards', () => {
  it('never caches stats: null and does not overwrite an existing non-null snapshot', () => {
    const storage = makeMemoryStorage()
    const baseMs = Date.parse('2026-12-29T20:00:00Z')
    const resetAtMs = getNextPacificMidnightMs(baseMs)

    expect(
      cacheStatsIfPresent(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        stats: null,
        fetchedAtMs: baseMs,
        resetAtMs,
      }),
    ).toBe(false)
    expect(
      loadStatsSnapshot(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        nowMs: baseMs,
      }),
    ).toBeNull()

    const realStats = makeSampleStats(25, 3100)
    expect(
      cacheStatsIfPresent(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        stats: realStats,
        fetchedAtMs: baseMs,
        resetAtMs,
      }),
    ).toBe(true)

    // Subsequent null response MUST NOT clobber the cached snapshot.
    expect(
      cacheStatsIfPresent(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        stats: null,
        fetchedAtMs: baseMs + 5_000,
        resetAtMs,
      }),
    ).toBe(false)
    expect(
      loadStatsSnapshot(storage, {
        projectId: 'proj-a',
        day: '2026-12-29',
        revision: 'rev-1',
        nowMs: baseMs + 5_000,
      })?.snapshot.stats,
    ).toEqual(realStats)
  })

  it('maps permission-denied and App Check failed-precondition to non-retryable app_check_failed', () => {
    const denied = mapFirebaseError({
      code: 'functions/permission-denied',
      message: 'Forbidden',
    })
    expect(denied.code).toBe('app_check_failed')
    expect(denied.retryable).toBe(false)

    const precond = mapFirebaseError({
      code: 'functions/failed-precondition',
      message: 'App Check token is invalid',
    })
    expect(precond.code).toBe('app_check_failed')
    expect(precond.retryable).toBe(false)
  })

  it('preserves server bounds and scoringVersion from non-completed getDaily responses on final submit', () => {
    const customBounds = {
      south: 38.5,
      west: -121.8,
      north: 38.6,
      east: -121.7,
    }
    const resolved = resolveCompletedMetadata(
      {
        serverTimeMs: 1000,
        day: '2026-12-29',
        resetAtMs: 9000,
        revision: 'rev-1',
        status: 'completed',
        acceptedOperationId: 'op_12345678',
        idempotentReplay: false,
        conflict: false,
        result: null,
        results: [],
        nextIndex: 5,
        nextMedia: null,
        totalScore: 0,
        stats: null,
      },
      { bounds: customBounds, scoringVersion: 3 },
      null,
    )
    expect(resolved).toEqual({ bounds: customBounds, scoringVersion: 3 })
  })

  it('resets active round UI on day rollover, index change, completion, or expiry, and blocks racing beginRound', () => {
    const prev = {
      day: '2026-12-29',
      revision: 'rev-1',
      status: 'in_progress' as const,
      currentIndex: 1,
    }
    expect(shouldResetActiveRoundOnSync(prev, { ...prev })).toBe(false)
    expect(shouldResetActiveRoundOnSync(prev, { ...prev, day: '2026-12-30' })).toBe(true)
    expect(shouldResetActiveRoundOnSync(prev, { ...prev, revision: 'rev-2' })).toBe(true)
    expect(shouldResetActiveRoundOnSync(prev, { ...prev, currentIndex: 2 })).toBe(true)
    expect(shouldResetActiveRoundOnSync(prev, { ...prev, status: 'completed' })).toBe(true)
    expect(shouldResetActiveRoundOnSync(prev, { ...prev, status: 'expired' })).toBe(true)

    const baseGuard = {
      phase: 'loading',
      roundToken: 1,
      mapReadyToken: 1,
      sceneReadyToken: 1,
      lockKey: 'k1',
      activeLockKey: null,
      submitInFlight: false,
      pendingSubmitActive: false,
    }
    expect(canStartBeginRound(baseGuard)).toBe(true)
    expect(canStartBeginRound({ ...baseGuard, activeLockKey: 'k1' })).toBe(false)
    expect(canStartBeginRound({ ...baseGuard, pendingSubmitActive: true })).toBe(false)
    expect(canStartBeginRound({ ...baseGuard, submitInFlight: true })).toBe(false)
    expect(canStartBeginRound({ ...baseGuard, mapReadyToken: null })).toBe(false)
  })
})
