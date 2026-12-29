import {
  CRITICAL_THRESHOLD_SECONDS,
  WARNING_THRESHOLD_SECONDS,
} from '../contracts'
import type { RoundResult } from '../contracts'
export {
  haversineDistanceMeters,
  scoreDistanceMeters,
  type DistanceScore,
} from '../../shared/scoring.ts'

/** Sums the displayed points across completed round results. */
export function computeTotalScore(results: readonly RoundResult[]): number {
  return results.reduce((total, result) => total + result.points, 0)
}

/** Computes whole seconds remaining until deadlineMs, rounded up to match 0:01 display. */
export function computeRemainingSeconds(
  deadlineMs: number | null,
  now: number,
): number | null {
  if (deadlineMs === null) {
    return null
  }
  return Math.ceil(Math.max(0, deadlineMs - now) / 1000)
}

/** Returns true when the countdown is in the warning band (1..30 seconds). */
export function isWarningTime(remainingSeconds: number | null): boolean {
  return (
    remainingSeconds !== null &&
    remainingSeconds > 0 &&
    remainingSeconds <= WARNING_THRESHOLD_SECONDS
  )
}

/** Returns true when the countdown is in the critical band (1..10 seconds). */
export function isCriticalTime(remainingSeconds: number | null): boolean {
  return (
    remainingSeconds !== null &&
    remainingSeconds > 0 &&
    remainingSeconds <= CRITICAL_THRESHOLD_SECONDS
  )
}
