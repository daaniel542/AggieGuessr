import {
  CRITICAL_THRESHOLD_SECONDS,
  FULL_SCORE_RADIUS_METERS,
  isFinitePoint,
  MAX_ROUND_POINTS,
  WARNING_THRESHOLD_SECONDS,
} from '../contracts'
import type { Point, RoundResult } from '../contracts'

const MEAN_EARTH_RADIUS_METERS = 6_371_000
const DEGREES_TO_RADIANS = Math.PI / 180

export interface DistanceScore {
  readonly meters: number
  readonly points: number
}

/**
 * Converts a geographic distance in meters to rounded whole meters and round points.
 * Points = max(0, MAX_ROUND_POINTS - max(0, meters - FULL_SCORE_RADIUS_METERS)).
 */
export function scoreDistanceMeters(distanceMeters: number): DistanceScore {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    throw new RangeError(
      `Expected finite non-negative distance in meters, received ${String(distanceMeters)}`,
    )
  }

  const meters = Math.round(distanceMeters) || 0
  const points = Math.max(
    0,
    MAX_ROUND_POINTS - Math.max(0, meters - FULL_SCORE_RADIUS_METERS),
  )

  return { meters, points }
}

/**
 * Computes great-circle distance in meters using the haversine formula
 * with mean Earth radius 6,371,000 m.
 */
export function haversineDistanceMeters(a: Point, b: Point): number {
  if (!isFinitePoint(a) || !isFinitePoint(b)) {
    throw new RangeError('Expected finite geographic points for haversine distance')
  }

  const lat1 = a.lat * DEGREES_TO_RADIANS
  const lat2 = b.lat * DEGREES_TO_RADIANS
  const deltaLat = (b.lat - a.lat) * DEGREES_TO_RADIANS
  const deltaLng = (b.lng - a.lng) * DEGREES_TO_RADIANS

  const sinHalfLat = Math.sin(deltaLat / 2)
  const sinHalfLng = Math.sin(deltaLng / 2)

  const h =
    sinHalfLat * sinHalfLat +
    Math.cos(lat1) * Math.cos(lat2) * sinHalfLng * sinHalfLng
  const clamped = Math.min(1, Math.max(0, h))

  return 2 * MEAN_EARTH_RADIUS_METERS * Math.asin(Math.sqrt(clamped))
}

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
