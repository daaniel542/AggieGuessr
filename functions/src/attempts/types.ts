import type { Firestore } from 'firebase-admin/firestore'
import type {
  DailyAttemptStatus,
  DailyDateKey,
  DailyRoundResult,
} from '../../../shared/daily.ts'

export const ATTEMPTS_SUBCOLLECTION = 'attempts'

/**
 * Authoritative server-side attempt document stored at
 * `days/{YYYY-MM-DD}/attempts/{uid}`.
 */
export interface StoredAttemptDoc {
  readonly day: DailyDateKey
  readonly uid: string
  readonly revision: string
  readonly scoringVersion: number
  readonly status: DailyAttemptStatus
  readonly currentIndex: number
  readonly currentDeadlineMs: number | null
  readonly roundDeadlines: Readonly<Record<string, number>>
  readonly acceptedOperations: Readonly<Record<string, DailyRoundResult>>
  readonly results: readonly DailyRoundResult[]
  readonly totalScore: number
  readonly createdAtMs: number
  readonly updatedAtMs: number
  readonly expiresAtMs: number
}

/** Injectable dependencies passed to pure attempt service handlers. */
export interface AttemptServiceContext {
  readonly db: Firestore
  readonly uid: string
  readonly nowMs: number
  readonly projectId: string
}
