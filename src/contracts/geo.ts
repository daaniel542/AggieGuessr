export interface Point {
  readonly lat: number
  readonly lng: number
}

export interface Bounds {
  readonly south: number
  readonly west: number
  readonly north: number
  readonly east: number
}

/**
 * Default padded rectangular bounds covering the core UC Davis campus.
 * Authoritative bounds always come from the validated Catalog.
 */
export const UC_DAVIS_DEFAULT_BOUNDS: Bounds = {
  south: 38.526,
  west: -121.772,
  north: 38.548,
  east: -121.734,
}

export function isFinitePoint(point: Point): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  )
}

export function isPointInBounds(point: Point, bounds: Bounds): boolean {
  return (
    isFinitePoint(point) &&
    point.lat >= bounds.south &&
    point.lat <= bounds.north &&
    point.lng >= bounds.west &&
    point.lng <= bounds.east
  )
}
