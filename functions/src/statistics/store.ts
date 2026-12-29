import type {
  DocumentData,
  DocumentReference,
  Firestore,
  Transaction,
} from 'firebase-admin/firestore'
import {
  isValidDateKey,
  type DailyDateKey,
  type DailyStatsRaw,
  type DailyStatsSummary,
} from '../../../shared/daily.ts'
import {
  addScoreToStats,
  createEmptyStatsRaw,
  toStatsSummary,
} from './math.ts'

export const STATS_DOC_ID = 'summary'

const DAYS_COLLECTION = 'days'
const STATS_SUBCOLLECTION = 'stats'

/** Returns the Firestore reference for `days/{day}/stats/summary`. */
export function getStatsDocRef(
  db: Firestore,
  day: DailyDateKey,
): DocumentReference<DocumentData> {
  if (!isValidDateKey(day)) {
    throw new RangeError(`Expected valid Pacific date key YYYY-MM-DD, received ${String(day)}`)
  }
  return db
    .collection(DAYS_COLLECTION)
    .doc(day)
    .collection(STATS_SUBCOLLECTION)
    .doc(STATS_DOC_ID)
}

/** Parses and validates a Firestore stats document into `DailyStatsRaw`. */
export function parseStatsDoc(
  data: Record<string, unknown> | undefined,
  fallbackUpdatedAtMs: number = 0,
): DailyStatsRaw | null {
  if (!data || typeof data !== 'object') {
    return null
  }
  const { count, sum, sumSquares, updatedAtMs } = data
  if (
    typeof count !== 'number' ||
    !Number.isFinite(count) ||
    !Number.isInteger(count) ||
    count < 0
  ) {
    return null
  }
  if (typeof sum !== 'number' || !Number.isFinite(sum) || sum < 0) {
    return null
  }
  if (typeof sumSquares !== 'number' || !Number.isFinite(sumSquares) || sumSquares < 0) {
    return null
  }
  if (count === 0 && (sum !== 0 || sumSquares !== 0)) {
    return null
  }
  const resolvedUpdatedAtMs =
    typeof updatedAtMs === 'number' && Number.isFinite(updatedAtMs)
      ? updatedAtMs
      : Number.isFinite(fallbackUpdatedAtMs)
        ? fallbackUpdatedAtMs
        : 0

  return {
    count,
    sum,
    sumSquares,
    updatedAtMs: resolvedUpdatedAtMs,
  }
}

/** Reads `days/{day}/stats/summary` within an active Firestore transaction. */
export async function readStatsInTransaction(
  tx: Transaction,
  db: Firestore,
  day: DailyDateKey,
): Promise<DailyStatsRaw | null> {
  const ref = getStatsDocRef(db, day)
  const snapshot = await tx.get(ref)
  if (!snapshot.exists) {
    return null
  }
  return parseStatsDoc(snapshot.data() as Record<string, unknown> | undefined)
}

/**
 * Computes the next aggregate counters and stages `tx.set(ref, nextRaw)`.
 * Pure with respect to external systems: safe inside repeatable Firestore transactions.
 */
export function writeStatsIncrementInTransaction(
  tx: Transaction,
  db: Firestore,
  day: DailyDateKey,
  existing: DailyStatsRaw | null,
  totalScore: number,
  nowMs: number,
): DailyStatsSummary {
  const base = existing ?? createEmptyStatsRaw(nowMs)
  const nextRaw = addScoreToStats(base, totalScore, nowMs)
  const ref = getStatsDocRef(db, day)
  tx.set(ref, nextRaw)
  return toStatsSummary(nextRaw)
}

/** Reads and summarizes `days/{day}/stats/summary` outside a transaction. */
export async function readStatsSummary(
  db: Firestore,
  day: DailyDateKey,
): Promise<DailyStatsSummary | null> {
  const ref = getStatsDocRef(db, day)
  const snapshot = await ref.get()
  if (!snapshot.exists) {
    return null
  }
  const raw = parseStatsDoc(snapshot.data() as Record<string, unknown> | undefined)
  return raw ? toStatsSummary(raw) : null
}
