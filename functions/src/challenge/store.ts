import type { Firestore } from 'firebase-admin/firestore'
import {
  formatDateKey,
  getNextPacificMidnightMs,
  isValidDateKey,
  type DailyDateKey,
} from '../../../shared/daily.ts'
import {
  CHALLENGE_COLLECTION,
  DEFAULT_MIN_RUNWAY_DAYS,
  type ChallengeCacheStats,
  type LoadDailyChallengeOptions,
  type PublishingRunwayResult,
  type StoredDailyChallenge,
} from './types.ts'

interface CacheEntry {
  readonly challenge: StoredDailyChallenge | null
  readonly expiresAtMs: number
}

const NEGATIVE_CACHE_TTL_MS = 20_000
const challengeCache = new Map<string, CacheEntry>()
const inflightLoads = new Map<string, Promise<StoredDailyChallenge | null>>()

function resolveProjectId(explicit?: string): string {
  return (
    explicit ??
    process.env.GCLOUD_PROJECT ??
    process.env.GOOGLE_CLOUD_PROJECT ??
    'default'
  )
}

function buildCacheKey(projectId: string, day: DailyDateKey): string {
  return `${projectId}:${day}`
}

function evictExpiredEntries(nowMs: number): void {
  for (const [key, entry] of challengeCache) {
    if (nowMs >= entry.expiresAtMs) {
      challengeCache.delete(key)
    }
  }
}

function addCalendarDays(day: DailyDateKey, offsetDays: number): DailyDateKey {
  const [year, month, date] = day.split('-').map(Number)
  const utc = new Date(Date.UTC(year, month - 1, date + offsetDays))
  return formatDateKey(
    utc.getUTCFullYear(),
    utc.getUTCMonth() + 1,
    utc.getUTCDate(),
  )
}

/**
 * Loads an immutable daily challenge document with warm in-memory caching,
 * simultaneous in-flight request deduplication, and Pacific-midnight expiry.
 *
 * Missing (`null`) documents are negatively cached for `NEGATIVE_CACHE_TTL_MS`
 * (capped at Pacific midnight) to prevent read storms; failed reads are never cached.
 */
export async function loadDailyChallenge(
  db: Firestore,
  day: DailyDateKey,
  options?: LoadDailyChallengeOptions,
): Promise<StoredDailyChallenge | null> {
  if (!isValidDateKey(day)) {
    throw new RangeError(`Invalid daily date key: "${String(day)}"`)
  }

  const nowMs = options?.nowMs ?? Date.now()
  if (!Number.isFinite(nowMs)) {
    throw new RangeError(`Expected finite nowMs, received ${String(nowMs)}`)
  }

  const projectId = resolveProjectId(options?.projectId)
  const key = buildCacheKey(projectId, day)

  evictExpiredEntries(nowMs)

  const cached = challengeCache.get(key)
  if (cached && nowMs < cached.expiresAtMs) {
    return cached.challenge
  }

  const existingInflight = inflightLoads.get(key)
  if (existingInflight) {
    return existingInflight
  }

  let loadPromise: Promise<StoredDailyChallenge | null> | undefined
  loadPromise = (async () => {
    try {
      const snapshot = await db.collection(CHALLENGE_COLLECTION).doc(day).get()
      if (!snapshot.exists) {
        const expiresAtMs = Math.min(
          nowMs + NEGATIVE_CACHE_TTL_MS,
          getNextPacificMidnightMs(nowMs),
        )
        if (nowMs < expiresAtMs) {
          challengeCache.set(key, { challenge: null, expiresAtMs })
        }
        return null
      }
      const data = snapshot.data() as StoredDailyChallenge | undefined
      if (!data) {
        const expiresAtMs = Math.min(
          nowMs + NEGATIVE_CACHE_TTL_MS,
          getNextPacificMidnightMs(nowMs),
        )
        if (nowMs < expiresAtMs) {
          challengeCache.set(key, { challenge: null, expiresAtMs })
        }
        return null
      }
      const expiresAtMs = getNextPacificMidnightMs(nowMs)
      if (nowMs < expiresAtMs) {
        challengeCache.set(key, { challenge: data, expiresAtMs })
      }
      return data
    } finally {
      if (inflightLoads.get(key) === loadPromise) {
        inflightLoads.delete(key)
      }
    }
  })()

  inflightLoads.set(key, loadPromise)
  return loadPromise
}

/** Clears both cached entries and tracked in-flight promises (test helper). */
export function clearChallengeCacheForTests(): void {
  challengeCache.clear()
  inflightLoads.clear()
}

/** Returns current in-memory cache and in-flight read counts. */
export function getChallengeCacheStats(): ChallengeCacheStats {
  return {
    entries: challengeCache.size,
    inflight: inflightLoads.size,
  }
}

/**
 * Checks whether at least `minDays` consecutive daily challenges (starting at
 * `fromDay`) are published in Firestore.
 */
export async function checkPublishingRunway(
  db: Firestore,
  fromDay: DailyDateKey,
  minDays: number = DEFAULT_MIN_RUNWAY_DAYS,
): Promise<PublishingRunwayResult> {
  if (!isValidDateKey(fromDay)) {
    throw new RangeError(`Invalid fromDay date key: "${String(fromDay)}"`)
  }
  if (!Number.isInteger(minDays) || minDays < 0) {
    throw new RangeError(`Expected non-negative integer minDays, received ${String(minDays)}`)
  }

  const targetDays: DailyDateKey[] = []
  for (let offset = 0; offset < minDays; offset += 1) {
    targetDays.push(addCalendarDays(fromDay, offset))
  }

  const snapshots = await Promise.all(
    targetDays.map((day) => db.collection(CHALLENGE_COLLECTION).doc(day).get()),
  )

  const missingDays: DailyDateKey[] = []
  for (let i = 0; i < targetDays.length; i += 1) {
    if (!snapshots[i]?.exists) {
      missingDays.push(targetDays[i])
    }
  }

  const remainingDays = targetDays.length - missingDays.length
  return {
    remainingDays,
    lowRunway: remainingDays < minDays,
    missingDays,
  }
}
