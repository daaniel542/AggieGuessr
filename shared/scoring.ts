/**
 * Shared pure distance and scoring helpers used by both the web client and
 * Firebase Cloud Functions. Dependency-free so it runs identically in browser
 * and Node.
 */

import {
  FULL_SCORE_RADIUS_METERS,
  isDailyPointFinite,
  MAX_ROUND_POINTS,
} from './daily.ts'
import type { DailyPoint } from './daily.ts'

const MEAN_EARTH_RADIUS_METERS = 6_371_000
const DEGREES_TO_RADIANS = Math.PI / 180

export interface DistanceScore {
  readonly meters: number
  readonly points: number
}

/**
 * Converts a geographic distance in meters to rounded whole meters and round points.
 * Through 20 m awards 1,000 points, then subtracts 1 point per additional meter down to 0.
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
export function haversineDistanceMeters(a: DailyPoint, b: DailyPoint): number {
  if (!isDailyPointFinite(a) || !isDailyPointFinite(b)) {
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

/** Scores a pin against the authoritative starting coordinate. */
export function scoreRoundGuess(
  guessPoint: DailyPoint | null,
  startPoint: DailyPoint,
  distanceFn: (a: DailyPoint, b: DailyPoint) => number = haversineDistanceMeters,
): { readonly distanceMeters: number | null; readonly points: number } {
  if (guessPoint === null) {
    return { distanceMeters: null, points: 0 }
  }
  const rawDistance = distanceFn(guessPoint, startPoint)
  const { meters, points } = scoreDistanceMeters(rawDistance)
  return { distanceMeters: meters, points }
}

/** Sums points across completed round results. */
export function computeTotalScoreFromResults(
  results: readonly { readonly points: number }[],
): number {
  return results.reduce((total, result) => total + result.points, 0)
}
