import type { Firestore } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_DAILY_BOUNDS,
  DAILY_SCORING_VERSION,
  getNextPacificMidnightMs,
  getPacificMidnightMs,
  type DailySafeAsset,
  type DailySafeMedia,
} from '../../../shared/daily.ts'
import {
  assertNoAnswerLeak,
  checkPublishingRunway,
  clearChallengeCacheForTests,
  getChallengeCacheStats,
  getRoundPrivateData,
  loadDailyChallenge,
  toRevealMedia,
  toSafeMedia,
  type StoredDailyChallenge,
} from './index.ts'

function makeAsset(id: string, kind: 'photo' | 'sphere' = 'photo'): DailySafeAsset {
  return {
    id,
    url: `/media/v1/${id}.jpg`,
    kind,
    width: kind === 'sphere' ? 4096 : 1200,
    height: kind === 'sphere' ? 2048 : 900,
    alt: 'Neutral campus scene',
    credit: {
      sourceUrl: 'https://example.org/source',
      creator: 'Test Photographer',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      edits: 'Resized and stripped EXIF.',
      verifiedAt: '2026-12-29',
    },
  }
}

function makeChallenge(day = '2026-12-29'): StoredDailyChallenge {
  return {
    day,
    revision: `rev-${day}-abc12345`,
    scoringVersion: DAILY_SCORING_VERSION,
    bounds: DEFAULT_DAILY_BOUNDS,
    roundIds: ['r1', 'r2', 'r3', 'r4', 'r5'],
    rounds: [
      {
        roundId: 'r1',
        kind: 'photo',
        label: 'Secret Landmark 1',
        revealNote: 'Hidden note 1',
        startPoint: { lat: 38.5376, lng: -121.7476 },
        safeRound: { kind: 'photo', id: 'r1', assetId: 'a1' },
      },
      {
        roundId: 'r2',
        kind: 'walk',
        label: 'Secret Walk 2',
        revealNote: 'Hidden note 2',
        startPoint: { lat: 38.5416, lng: -121.7503 },
        safeRound: {
          kind: 'walk',
          id: 'r2',
          startNodeId: 'n1',
          initialYaw: 15,
          initialPitch: 0,
          fallbackAssetId: 'a2-fallback',
          nodes: [
            {
              id: 'n1',
              sphereAssetId: 'a2-s1',
              links: [
                {
                  targetNodeId: 'n2',
                  yaw: 90,
                  pitch: 0,
                  arrivalYaw: 90,
                  label: 'Step forward along path',
                },
              ],
            },
            {
              id: 'n2',
              sphereAssetId: 'a2-s2',
              links: [
                {
                  targetNodeId: 'n1',
                  yaw: -90,
                  pitch: 0,
                  arrivalYaw: -90,
                  label: 'Step back along path',
                },
              ],
            },
          ],
        },
      },
      {
        roundId: 'r3',
        kind: 'photo',
        label: 'Secret Landmark 3',
        startPoint: { lat: 38.5421, lng: -121.7495 },
        safeRound: { kind: 'photo', id: 'r3', assetId: 'a3' },
      },
      {
        roundId: 'r4',
        kind: 'photo',
        label: 'Secret Landmark 4',
        startPoint: { lat: 38.5427, lng: -121.7497 },
        safeRound: { kind: 'photo', id: 'r4', assetId: 'a4' },
      },
      {
        roundId: 'r5',
        kind: 'photo',
        label: 'Secret Landmark 5',
        startPoint: { lat: 38.5345, lng: -121.7475 },
        safeRound: { kind: 'photo', id: 'r5', assetId: 'a5' },
      },
    ],
    assets: {
      a1: makeAsset('a1', 'photo'),
      'a2-fallback': makeAsset('a2-fallback', 'photo'),
      'a2-s1': makeAsset('a2-s1', 'sphere'),
      'a2-s2': makeAsset('a2-s2', 'sphere'),
      a3: makeAsset('a3', 'photo'),
      a4: makeAsset('a4', 'photo'),
      a5: makeAsset('a5', 'photo'),
    },
    createdAtMs: Date.UTC(2026, 11, 29, 8, 0, 0),
    publishedBy: 'unit-test',
  }
}

function makeMockDb(
  docs: Record<string, StoredDailyChallenge>,
  options?: {
    onGet?: (docId: string) => Promise<{ exists: boolean; data: () => StoredDailyChallenge | undefined }>
  },
) {
  const get = vi.fn(async (docId: string) => {
    if (options?.onGet) {
      return options.onGet(docId)
    }
    const found = docs[docId]
    return {
      exists: Boolean(found),
      data: () => found,
    }
  })

  const db = {
    collection: vi.fn(() => ({
      doc: vi.fn((docId: string) => ({
        get: () => get(docId),
      })),
    })),
  } as unknown as Firestore

  return { db, get }
}

describe('challenge sanitize', () => {
  it('toSafeMedia strips cameras, startPoints, labels, revealNotes, and future assets for photo rounds', () => {
    const challenge = makeChallenge()
    // Inject extra private fields on the underlying stored objects to confirm explicit allow-list cloning.
    const dirty = {
      ...challenge,
      rounds: challenge.rounds.map((r, idx) =>
        idx === 0
          ? {
              ...r,
              safeRound: {
                ...r.safeRound,
                camera: { lat: 38.5, lng: -121.7 },
                label: 'LEAKED',
                revealNote: 'LEAKED NOTE',
              } as typeof r.safeRound,
            }
          : r,
      ),
    }

    const media = toSafeMedia(dirty, 0)
    expect(media.roundId).toBe('r1')
    expect(media.roundNumber).toBe(1)
    expect(Object.keys(media.assets)).toEqual(['a1'])
    expect(JSON.stringify(media)).not.toContain('Secret Landmark')
    expect(JSON.stringify(media)).not.toContain('Hidden note')
    expect(JSON.stringify(media)).not.toContain('startPoint')
    expect(JSON.stringify(media)).not.toContain('camera')
    expect(JSON.stringify(media)).not.toContain('LEAKED')
    expect(() => assertNoAnswerLeak(media)).not.toThrow()
  })

  it('toSafeMedia handles walk rounds and preserves navigation link labels without leaking answers', () => {
    const challenge = makeChallenge()
    const media = toSafeMedia(challenge, 1)
    expect(media.roundId).toBe('r2')
    expect(media.roundNumber).toBe(2)
    expect(Object.keys(media.assets).sort()).toEqual(['a2-fallback', 'a2-s1', 'a2-s2'])
    expect(JSON.stringify(media)).not.toContain('Secret Walk 2')
    expect(JSON.stringify(media)).not.toContain('Hidden note 2')
    expect(JSON.stringify(media)).not.toContain('38.5416')
    expect(() => assertNoAnswerLeak(media)).not.toThrow()
  })

  it('getRoundPrivateData returns private metadata and rejects invalid indices', () => {
    const challenge = makeChallenge()
    const priv = getRoundPrivateData(challenge, 0)
    expect(priv.label).toBe('Secret Landmark 1')
    expect(priv.revealNote).toBe('Hidden note 1')
    expect(priv.startPoint).toEqual({ lat: 38.5376, lng: -121.7476 })
    expect(() => getRoundPrivateData(challenge, -1)).toThrow(RangeError)
    expect(() => getRoundPrivateData(challenge, 5)).toThrow(RangeError)
    expect(() => getRoundPrivateData(challenge, 1.5)).toThrow(RangeError)
  })

  it('assertNoAnswerLeak catches forbidden keys and extra/future assets', () => {
    const challenge = makeChallenge()
    const base = toSafeMedia(challenge, 0)

    const withCamera = {
      ...base,
      round: { ...base.round, camera: { lat: 38.5, lng: -121.7 } },
    } as unknown as DailySafeMedia
    expect(() => assertNoAnswerLeak(withCamera)).toThrow(/camera/)

    const withLabel = { ...base, label: 'Mrak Hall' } as unknown as DailySafeMedia
    expect(() => assertNoAnswerLeak(withLabel)).toThrow(/label/)

    const withRevealNote = { ...base, revealNote: 'By the lake' } as unknown as DailySafeMedia
    expect(() => assertNoAnswerLeak(withRevealNote)).toThrow(/revealNote/)

    const futureAsset = makeAsset('a3')
    const { sourceUrl: _omitted, ...safeFutureCredit } = futureAsset.credit
    const withFutureAsset = {
      ...base,
      assets: {
        ...base.assets,
        a3: { ...futureAsset, credit: safeFutureCredit },
      },
    } as DailySafeMedia
    expect(() => assertNoAnswerLeak(withFutureAsset)).toThrow(/future asset/)

    const withSourceUrl = {
      ...base,
      assets: {
        ...base.assets,
        a1: {
          ...base.assets.a1,
          credit: {
            ...base.assets.a1.credit,
            sourceUrl: 'https://commons.wikimedia.org/wiki/File:Mrak_Hall.jpg',
          },
        },
      },
    } as DailySafeMedia
    expect(() => assertNoAnswerLeak(withSourceUrl)).toThrow(/sourceUrl/)
  })

  it('toSafeMedia omits credit.sourceUrl while toRevealMedia preserves it for post-guess attribution', () => {
    const challenge = makeChallenge()
    const leakySourceUrl = 'https://commons.wikimedia.org/wiki/File:Mrak_Hall_Across_Lake_Spafford.jpg'
    const withAnswerInUrl: StoredDailyChallenge = {
      ...challenge,
      assets: {
        ...challenge.assets,
        a1: {
          ...challenge.assets.a1,
          credit: {
            ...challenge.assets.a1.credit,
            sourceUrl: leakySourceUrl,
          },
        },
      },
    }

    const safeMedia = toSafeMedia(withAnswerInUrl, 0)
    expect(safeMedia.assets.a1.credit.sourceUrl).toBeUndefined()
    expect('sourceUrl' in safeMedia.assets.a1.credit).toBe(false)
    expect(JSON.stringify(safeMedia)).not.toContain('Mrak_Hall')
    expect(() => assertNoAnswerLeak(safeMedia)).not.toThrow()

    const revealMedia = toRevealMedia(withAnswerInUrl, 0)
    expect(revealMedia.assets.a1.credit.sourceUrl).toBe(leakySourceUrl)
    expect(Object.keys(revealMedia.assets)).toEqual(['a1'])
    expect(JSON.stringify(revealMedia)).not.toContain('Secret Landmark')
    expect(JSON.stringify(revealMedia)).not.toContain('Hidden note')
    expect(JSON.stringify(revealMedia)).not.toContain('startPoint')
  })
})

describe('challenge store caching and runway', () => {
  beforeEach(() => {
    clearChallengeCacheForTests()
  })

  it('serves repeated calls from warm cache with a single Firestore read', async () => {
    const challenge = makeChallenge('2026-12-29')
    const { db, get } = makeMockDb({ '2026-12-29': challenge })
    const nowMs = Date.UTC(2026, 11, 29, 18, 0, 0) // 10:00 AM PST on 2026-12-29

    const first = await loadDailyChallenge(db, '2026-12-29', {
      nowMs,
      projectId: 'demo-aggieguessr',
    })
    const second = await loadDailyChallenge(db, '2026-12-29', {
      nowMs: nowMs + 60_000,
      projectId: 'demo-aggieguessr',
    })

    expect(first).toEqual(challenge)
    expect(second).toEqual(challenge)
    expect(get).toHaveBeenCalledTimes(1)
    expect(getChallengeCacheStats()).toEqual({ entries: 1, inflight: 0 })
  })

  it('deduplicates concurrent in-flight reads into one Firestore read', async () => {
    const challenge = makeChallenge('2026-12-29')
    let releaseRead!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseRead = resolve
    })

    const { db, get } = makeMockDb(
      {},
      {
        onGet: async () => {
          await gate
          return { exists: true, data: () => challenge }
        },
      },
    )

    const nowMs = Date.UTC(2026, 11, 29, 18, 0, 0)
    const p1 = loadDailyChallenge(db, '2026-12-29', { nowMs, projectId: 'demo-aggieguessr' })
    const p2 = loadDailyChallenge(db, '2026-12-29', { nowMs, projectId: 'demo-aggieguessr' })
    const p3 = loadDailyChallenge(db, '2026-12-29', { nowMs, projectId: 'demo-aggieguessr' })

    expect(getChallengeCacheStats()).toEqual({ entries: 0, inflight: 1 })
    releaseRead()

    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    expect(r1).toEqual(challenge)
    expect(r2).toEqual(challenge)
    expect(r3).toEqual(challenge)
    expect(get).toHaveBeenCalledTimes(1)
    expect(getChallengeCacheStats()).toEqual({ entries: 1, inflight: 0 })
  })

  it('evicts cached entries and reloads after Pacific midnight (including DST transition)', async () => {
    // 2026-11-01 is fall-back DST day in America/Los_Angeles (25-hour day).
    const dstDay = '2026-11-01'
    const challenge = makeChallenge(dstDay)
    const { db, get } = makeMockDb({ [dstDay]: challenge })

    const beforeMidnight = getNextPacificMidnightMs(getPacificMidnightMs(2026, 11, 1)) - 1
    const atMidnight = beforeMidnight + 1

    await loadDailyChallenge(db, dstDay, { nowMs: beforeMidnight, projectId: 'demo-aggieguessr' })
    expect(get).toHaveBeenCalledTimes(1)
    expect(getChallengeCacheStats().entries).toBe(1)

    await loadDailyChallenge(db, dstDay, { nowMs: atMidnight, projectId: 'demo-aggieguessr' })
    expect(get).toHaveBeenCalledTimes(2)
    expect(getChallengeCacheStats()).toEqual({ entries: 1, inflight: 0 })
  })

  it('does not cache failed reads and retries cleanly', async () => {
    const challenge = makeChallenge('2026-12-29')
    let attempt = 0
    const { db, get } = makeMockDb(
      {},
      {
        onGet: async () => {
          attempt += 1
          if (attempt === 1) {
            throw new Error('transient Firestore error')
          }
          return { exists: true, data: () => challenge }
        },
      },
    )

    const nowMs = Date.UTC(2026, 11, 29, 18, 0, 0)
    await expect(
      loadDailyChallenge(db, '2026-12-29', { nowMs, projectId: 'demo-aggieguessr' }),
    ).rejects.toThrow('transient Firestore error')

    expect(getChallengeCacheStats()).toEqual({ entries: 0, inflight: 0 })

    const recovered = await loadDailyChallenge(db, '2026-12-29', {
      nowMs,
      projectId: 'demo-aggieguessr',
    })
    expect(recovered).toEqual(challenge)
    expect(get).toHaveBeenCalledTimes(2)
    expect(getChallengeCacheStats()).toEqual({ entries: 1, inflight: 0 })
  })

  it('negatively caches missing (null) challenge documents for 20s and refetches after TTL', async () => {
    let published = false
    const challenge = makeChallenge('2026-12-29')
    const { db, get } = makeMockDb(
      {},
      {
        onGet: async () =>
          published
            ? { exists: true, data: () => challenge }
            : { exists: false, data: () => undefined },
      },
    )
    const nowMs = Date.UTC(2026, 11, 29, 18, 0, 0)

    const first = await loadDailyChallenge(db, '2026-12-29', {
      nowMs,
      projectId: 'demo-aggieguessr',
    })
    const second = await loadDailyChallenge(db, '2026-12-29', {
      nowMs: nowMs + 19_999,
      projectId: 'demo-aggieguessr',
    })

    expect(first).toBeNull()
    expect(second).toBeNull()
    expect(get).toHaveBeenCalledTimes(1)
    expect(getChallengeCacheStats()).toEqual({ entries: 1, inflight: 0 })

    // Once TTL expires, re-fetches from Firestore and picks up the newly published challenge.
    published = true
    const afterTtl = await loadDailyChallenge(db, '2026-12-29', {
      nowMs: nowMs + 20_000,
      projectId: 'demo-aggieguessr',
    })
    expect(afterTtl).toEqual(challenge)
    expect(get).toHaveBeenCalledTimes(2)
    expect(getChallengeCacheStats()).toEqual({ entries: 1, inflight: 0 })

    // clearChallengeCacheForTests clears negative cache entries as well.
    published = false
    clearChallengeCacheForTests()
    const missingAgain = await loadDailyChallenge(db, '2026-12-29', {
      nowMs: nowMs + 21_000,
      projectId: 'demo-aggieguessr',
    })
    expect(missingAgain).toBeNull()
    expect(get).toHaveBeenCalledTimes(3)
    clearChallengeCacheForTests()
    expect(getChallengeCacheStats()).toEqual({ entries: 0, inflight: 0 })
  })

  it('checkPublishingRunway flags fewer than 7 days and passes when full runway exists', async () => {
    const partialDocs: Record<string, StoredDailyChallenge> = {
      '2026-12-29': makeChallenge('2026-12-29'),
      '2026-12-30': makeChallenge('2026-12-30'),
      '2026-12-31': makeChallenge('2026-12-31'),
      '2027-01-01': makeChallenge('2027-01-01'),
      '2027-01-02': makeChallenge('2027-01-02'),
    }
    const partial = makeMockDb(partialDocs)
    const low = await checkPublishingRunway(partial.db, '2026-12-29')
    expect(low.remainingDays).toBe(5)
    expect(low.lowRunway).toBe(true)
    expect(low.missingDays).toEqual(['2027-01-03', '2027-01-04'])

    const fullDocs: Record<string, StoredDailyChallenge> = {
      ...partialDocs,
      '2027-01-03': makeChallenge('2027-01-03'),
      '2027-01-04': makeChallenge('2027-01-04'),
    }
    const full = makeMockDb(fullDocs)
    const ok = await checkPublishingRunway(full.db, '2026-12-29')
    expect(ok.remainingDays).toBe(7)
    expect(ok.lowRunway).toBe(false)
    expect(ok.missingDays).toEqual([])
  })
})
