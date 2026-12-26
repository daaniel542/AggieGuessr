import L from 'leaflet'
import type { Point } from '../contracts'

/**
 * Computes great-circle distance in meters using Leaflet's CRS calculation.
 */
export function leafletDistanceMeters(a: Point, b: Point): number {
  return L.latLng(a.lat, a.lng).distanceTo(L.latLng(b.lat, b.lng))
}
