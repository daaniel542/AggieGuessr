import 'leaflet/dist/leaflet.css'
import './campus-map.css'
import L from 'leaflet'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isPointInBounds } from '../contracts'
import type { Bounds, CampusMapProps, Point } from '../contracts'
import { leafletDistanceMeters } from './distance'

const GEOJSON_URL = `${import.meta.env.BASE_URL}map/uc-davis.geojson`
const COINCIDENT_THRESHOLD_METERS = 5
const KEYBOARD_PAN_PIXELS = 84
const DEFAULT_MIN_ZOOM = 13
const DEFAULT_MAX_ZOOM = 20
const REVEAL_MAX_ZOOM = 19

type LayerName = 'water' | 'waterway' | 'park' | 'building' | 'road' | 'landmark'

interface MapFeatureProps {
  readonly layer: LayerName
  readonly kind: string
  readonly name?: string
  readonly tier?: 1 | 2 | 3
}

type GeoJsonCoord = readonly [number, number]

type MapGeometry =
  | { readonly type: 'Point'; readonly coordinates: GeoJsonCoord }
  | { readonly type: 'LineString'; readonly coordinates: readonly GeoJsonCoord[] }
  | { readonly type: 'Polygon'; readonly coordinates: readonly (readonly GeoJsonCoord[])[] }

interface MapFeature {
  readonly type: 'Feature'
  readonly properties: MapFeatureProps
  readonly geometry: MapGeometry
}

interface MapFeatureCollection {
  readonly type: 'FeatureCollection'
  readonly features: readonly MapFeature[]
}

interface LabelCandidate {
  readonly id: string
  readonly name: string
  readonly normalizedName: string
  readonly tier: 1 | 2 | 3
  readonly priority: number
  readonly className: string
  readonly latLng: L.LatLng
  readonly fontSizePx: number
  readonly lineLength: number
  readonly lineCoords?: readonly GeoJsonCoord[]
}

function toLeafletBounds(bounds: Bounds): L.LatLngBounds {
  return L.latLngBounds(
    L.latLng(bounds.south, bounds.west),
    L.latLng(bounds.north, bounds.east),
  )
}

function isReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

function isMapFeatureCollection(value: unknown): value is MapFeatureCollection {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.type === 'FeatureCollection' && Array.isArray(record.features)
}

function getFeatureStyle(feature: MapFeature): L.PathOptions {
  const { layer, kind } = feature.properties
  if (layer === 'water') {
    return {
      stroke: true,
      color: '#7fb3d5',
      weight: 1,
      fill: true,
      fillColor: '#aad3ec',
      fillOpacity: 0.92,
      interactive: false,
    }
  }
  if (layer === 'waterway') {
    return {
      stroke: true,
      color: '#8bc0e0',
      weight: kind === 'river' ? 3.5 : 2.2,
      opacity: 0.9,
      fill: false,
      interactive: false,
    }
  }
  if (layer === 'park') {
    const isField = kind === 'pitch' || kind === 'stadium'
    const isGarden = kind === 'garden'
    return {
      stroke: true,
      color: isField ? '#b7d7b0' : '#c6dfbd',
      weight: 0.6,
      fill: true,
      fillColor: isField ? '#d2ead0' : isGarden ? '#cfe4c3' : '#dcecd5',
      fillOpacity: 0.85,
      interactive: false,
    }
  }
  if (layer === 'building') {
    const isNotable = kind === 'library' || kind === 'theatre' || kind === 'university'
    const isGarage = kind === 'garage'
    return {
      stroke: true,
      color: isNotable ? '#b9b2a4' : '#cbc4b8',
      weight: isNotable ? 1 : 0.7,
      fill: true,
      fillColor: isNotable ? '#dfd8cb' : isGarage ? '#d9d5ce' : '#e7e2d9',
      fillOpacity: 0.95,
      interactive: false,
    }
  }
  if (layer === 'road') {
    switch (kind) {
      case 'highway':
        return { stroke: true, color: '#e6c28b', weight: 4.2, opacity: 0.95, interactive: false }
      case 'major':
        return { stroke: true, color: '#ffffff', weight: 3.4, opacity: 0.98, interactive: false }
      case 'secondary':
        return { stroke: true, color: '#fdfcf9', weight: 2.4, opacity: 0.95, interactive: false }
      case 'local':
        return { stroke: true, color: '#faf8f3', weight: 1.6, opacity: 0.92, interactive: false }
      case 'cycleway':
        return {
          stroke: true,
          color: '#b89f86',
          weight: 1.2,
          opacity: 0.75,
          dashArray: '3 3',
          interactive: false,
        }
      case 'path':
        return {
          stroke: true,
          color: '#c4b59f',
          weight: 1.1,
          opacity: 0.72,
          dashArray: '2 2',
          interactive: false,
        }
      default:
        return { stroke: true, color: '#efeae0', weight: 1.2, opacity: 0.85, interactive: false }
    }
  }
  return { stroke: false, fill: false, interactive: false }
}

function getRoadCasingStyle(feature: MapFeature): L.PathOptions | null {
  if (feature.properties.layer !== 'road') return null
  switch (feature.properties.kind) {
    case 'highway':
      return { stroke: true, color: '#c4985a', weight: 5.8, opacity: 0.85, interactive: false }
    case 'major':
      return { stroke: true, color: '#c8c3b8', weight: 4.8, opacity: 0.85, interactive: false }
    case 'secondary':
      return { stroke: true, color: '#d5d0c5', weight: 3.4, opacity: 0.8, interactive: false }
    default:
      return null
  }
}

function computePolygonCenter(ring: readonly GeoJsonCoord[]): L.LatLng | null {
  if (ring.length < 3) return null
  let minLng = Infinity
  let maxLng = -Infinity
  let minLat = Infinity
  let maxLat = -Infinity
  let area2 = 0
  let cx = 0
  let cy = 0

  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i]
    const [x1, y1] = ring[i + 1]
    if (x0 < minLng) minLng = x0
    if (x0 > maxLng) maxLng = x0
    if (y0 < minLat) minLat = y0
    if (y0 > maxLat) maxLat = y0
    const cross = x0 * y1 - x1 * y0
    area2 += cross
    cx += (x0 + x1) * cross
    cy += (y0 + y1) * cross
  }

  if (Math.abs(area2) > 1e-10) {
    const lat = cy / (3 * area2)
    const lng = cx / (3 * area2)
    if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) {
      return L.latLng(lat, lng)
    }
  }
  return L.latLng((minLat + maxLat) / 2, (minLng + maxLng) / 2)
}

function computeLineLength(coords: readonly GeoJsonCoord[]): number {
  let total = 0
  for (let i = 0; i < coords.length - 1; i++) {
    const dx = coords[i + 1][0] - coords[i][0]
    const dy = coords[i + 1][1] - coords[i][1]
    total += Math.hypot(dx, dy)
  }
  return total
}

function lineMidpoint(coords: readonly GeoJsonCoord[]): L.LatLng {
  const half = computeLineLength(coords) / 2
  let acc = 0
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i]
    const [x1, y1] = coords[i + 1]
    const seg = Math.hypot(x1 - x0, y1 - y0)
    if (acc + seg >= half && seg > 0) {
      const t = (half - acc) / seg
      return L.latLng(y0 + t * (y1 - y0), x0 + t * (x1 - x0))
    }
    acc += seg
  }
  const mid = coords[Math.floor(coords.length / 2)]
  return L.latLng(mid[1], mid[0])
}

function buildLabelCandidates(collection: MapFeatureCollection): LabelCandidate[] {
  const candidates: LabelCandidate[] = []
  const bestRoadByName = new Map<string, LabelCandidate>()

  collection.features.forEach((feature, index) => {
    const { name, tier, layer, kind } = feature.properties
    if (!name || !tier) return
    const normalizedName = name.trim().toLowerCase()
    if (!normalizedName) return

    let latLng: L.LatLng | null = null
    let lineLength = 0
    let className = 'campus-map__label--minor'
    let fontSizePx = 10
    let priority = 50

    if (layer === 'road' || layer === 'waterway') {
      if (feature.geometry.type !== 'LineString' || feature.geometry.coordinates.length < 2) {
        return
      }
      lineLength = computeLineLength(feature.geometry.coordinates)
      latLng = lineMidpoint(feature.geometry.coordinates)
      if (layer === 'waterway') {
        className = 'campus-map__label--water'
        fontSizePx = 11
        priority = tier === 1 ? 15 : 28
      } else if (tier === 1) {
        className = 'campus-map__label--road-major'
        fontSizePx = 11
        priority = 12
      } else {
        className = 'campus-map__label--road-local'
        fontSizePx = 10.5
        priority = tier === 2 ? 32 : 55
      }

      const existing = bestRoadByName.get(normalizedName)
      if (!existing || lineLength > existing.lineLength) {
        bestRoadByName.set(normalizedName, {
          id: `line-${index}`,
          name,
          normalizedName,
          tier,
          priority,
          className,
          latLng,
          fontSizePx,
          lineLength,
          lineCoords: feature.geometry.coordinates,
        })
      }
      return
    }

    if (feature.geometry.type === 'Point') {
      const [lng, lat] = feature.geometry.coordinates
      latLng = L.latLng(lat, lng)
    } else if (feature.geometry.type === 'Polygon' && feature.geometry.coordinates[0]) {
      latLng = computePolygonCenter(feature.geometry.coordinates[0])
    }
    if (!latLng) return

    if (layer === 'water') {
      className = 'campus-map__label--water'
      fontSizePx = 11
      priority = 14
    } else if (layer === 'park') {
      className = 'campus-map__label--park'
      fontSizePx = 10.5
      priority = tier === 1 ? 16 : 36
    } else if (tier === 1) {
      className = 'campus-map__label--landmark'
      fontSizePx = 11.5
      priority = 10
    } else if (tier === 2 || kind === 'library' || kind === 'theatre') {
      className = 'campus-map__label--hall'
      fontSizePx = 10.5
      priority = 24
    } else {
      className = 'campus-map__label--minor'
      fontSizePx = 10
      priority = 48
    }

    candidates.push({
      id: `feat-${index}`,
      name,
      normalizedName,
      tier,
      priority,
      className,
      latLng,
      fontSizePx,
      lineLength: 0,
    })
  })

  for (const road of bestRoadByName.values()) {
    candidates.push(road)
  }

  candidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    if (a.priority !== b.priority) return a.priority - b.priority
    return b.lineLength - a.lineLength
  })

  return candidates
}

function showsResult(phase: CampusMapProps['phase']) {
  return phase === 'revealed' || phase === 'recap'
}

function createPinIcon(variant: 'you' | 'start' | 'combined', label: string): L.DivIcon {
  const safeLabel = label
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  return L.divIcon({
    className: 'campus-map__pin-icon',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div class="campus-map__marker campus-map__marker--${variant}"><span class="campus-map__marker-badge">${safeLabel}</span><span class="campus-map__marker-shape"></span></div>`,
  })
}

function maxTierForZoom(zoom: number): 1 | 2 | 3 {
  if (zoom <= 14) return 1
  if (zoom <= 16) return 2
  return 3
}

interface Box {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

function boxesOverlap(a: Box, b: Box, margin = 4): boolean {
  return !(
    a.right + margin < b.left ||
    a.left - margin > b.right ||
    a.bottom + margin < b.top ||
    a.top - margin > b.bottom
  )
}

export function CampusMap({
  bounds,
  phase,
  roundToken,
  expanded,
  onToggleExpanded,
  guessPoint,
  revealResult,
  onPinChange,
  onPinRejected,
  onReady,
  onError,
  expandButtonRef,
}: CampusMapProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const mapElRef = useRef<HTMLDivElement | null>(null)
  const labelsElRef = useRef<HTMLDivElement | null>(null)

  const mapRef = useRef<L.Map | null>(null)
  const baseLayerGroupRef = useRef<L.LayerGroup | null>(null)
  const guessMarkerRef = useRef<L.Marker | null>(null)
  const revealLayerGroupRef = useRef<L.LayerGroup | null>(null)
  const candidatesRef = useRef<LabelCandidate[]>([])

  const boundsRef = useRef(bounds)
  const phaseRef = useRef(phase)
  const roundTokenRef = useRef(roundToken)
  const expandedRef = useRef(expanded)
  const revealResultRef = useRef(revealResult)
  const labelRafRef = useRef<number | null>(null)
  const onPinChangeRef = useRef(onPinChange)
  const onPinRejectedRef = useRef(onPinRejected)
  const onReadyRef = useRef(onReady)
  const onErrorRef = useRef(onError)
  const onToggleExpandedRef = useRef(onToggleExpanded)

  const geojsonLoadedRef = useRef(false)
  const geojsonFailedRef = useRef(false)
  const activeLoadIdRef = useRef<number | null>(null)
  const loadSeqRef = useRef(0)
  const canvasRendererRef = useRef<L.Canvas | null>(null)
  const readyTokenRef = useRef<number | null>(null)
  const fittedTokenRef = useRef<number | null>(null)
  const prevExpandedRef = useRef(expanded)
  const draggingRef = useRef(false)

  const [isLoading, setIsLoading] = useState(true)
  const [isFocused, setIsFocused] = useState(false)

  useLayoutEffect(() => {
    boundsRef.current = bounds
    phaseRef.current = phase
    roundTokenRef.current = roundToken
    expandedRef.current = expanded
    revealResultRef.current = revealResult
    onPinChangeRef.current = onPinChange
    onPinRejectedRef.current = onPinRejected
    onReadyRef.current = onReady
    onErrorRef.current = onError
    onToggleExpandedRef.current = onToggleExpanded
  })

  const renderLabels = useCallback(() => {
    const map = mapRef.current
    const container = labelsElRef.current
    if (!map || !container) return

    const size = map.getSize()
    if (size.x === 0 || size.y === 0) {
      container.replaceChildren()
      return
    }

    const zoom = map.getZoom()
    const maxTier = maxTierForZoom(zoom)
    const mapBounds = map.getBounds()
    const placed: Box[] = []
    const seenNames = new Set<string>()
    const fragment = document.createDocumentFragment()

    // Give result markers and the distance priority over base-map labels.
    const result = revealResultRef.current
    if (showsResult(phaseRef.current) && result) {
      const start = map.latLngToContainerPoint(result.startPoint)
      placed.push({ left: start.x - 62, right: start.x + 62, top: start.y - 66, bottom: start.y + 16 })
      if (!result.guessPoint) {
        map.getContainer().classList.remove('campus-map__canvas--lower-start', 'campus-map__canvas--lower-guess')
      } else if (result.distanceMeters !== null) {
        const guess = map.latLngToContainerPoint(result.guessPoint)
        // Move the badge on the lower marker below its pin to keep the line legible.
        const canvas = map.getContainer()
        const stacked = Math.abs(start.x - guess.x) < 180
        canvas.classList.toggle('campus-map__canvas--lower-start', stacked && start.y > guess.y)
        canvas.classList.toggle('campus-map__canvas--lower-guess', stacked && start.y <= guess.y)
        placed.push({ left: guess.x - 48, right: guess.x + 48, top: guess.y - 40, bottom: guess.y + 40 })
        if (guess.distanceTo(start) >= 110) {
          const mid = start.add(guess).divideBy(2)
          const label = document.createElement('span')
          label.className = 'campus-map__distance'
          label.textContent = `${result.distanceMeters.toLocaleString('en-US')} m`
          label.style.left = `${mid.x}px`
          label.style.top = `${mid.y}px`
          fragment.appendChild(label)
          placed.push({ left: mid.x - 38, right: mid.x + 38, top: mid.y - 14, bottom: mid.y + 14 })
        }
      }
    }

    // Reserve a small corner box for the attribution bar at the bottom
    const bottomReserve = expandedRef.current ? 26 : 22

    for (const candidate of candidatesRef.current) {
      if (candidate.tier > maxTier) continue
      if (seenNames.has(candidate.normalizedName)) continue

      let targetLatLng = candidate.latLng
      if (candidate.lineCoords && candidate.lineCoords.length >= 2) {
        // Pick midpoint of points inside current viewport if available
        let foundInside: L.LatLng | null = null
        const midIdx = Math.floor(candidate.lineCoords.length / 2)
        for (let offset = 0; offset < candidate.lineCoords.length; offset++) {
          const idx =
            offset % 2 === 0
              ? midIdx + Math.floor(offset / 2)
              : midIdx - Math.ceil(offset / 2)
          if (idx < 0 || idx >= candidate.lineCoords.length) continue
          const [lng, lat] = candidate.lineCoords[idx]
          const ll = L.latLng(lat, lng)
          if (mapBounds.contains(ll)) {
            foundInside = ll
            break
          }
        }
        if (!foundInside) continue
        targetLatLng = foundInside
      } else if (!mapBounds.contains(targetLatLng)) {
        continue
      }

      const pt = map.latLngToContainerPoint(targetLatLng)
      const charWidth =
        candidate.className === 'campus-map__label--road-major'
          ? candidate.fontSizePx * 0.68
          : candidate.fontSizePx * 0.58
      const width = Math.ceil(candidate.name.length * charWidth + 8)
      const height = Math.ceil(candidate.fontSizePx * 1.35 + 2)

      const box: Box = {
        left: pt.x - width / 2,
        right: pt.x + width / 2,
        top: pt.y - height / 2,
        bottom: pt.y + height / 2,
      }

      if (
        box.left < 6 ||
        box.right > size.x - 6 ||
        box.top < 6 ||
        box.bottom > size.y - bottomReserve
      ) {
        continue
      }

      // Reserve the top-left zoom / collapse control zone so labels never hide behind buttons
      const zoomExclusion = expandedRef.current
        ? { left: 0, right: 230, top: 0, bottom: 215 }
        : { left: 0, right: 52, top: 0, bottom: 84 }
      if (boxesOverlap(box, zoomExclusion, 2)) {
        continue
      }

      let collides = false
      for (const existing of placed) {
        if (boxesOverlap(box, existing, 5)) {
          collides = true
          break
        }
      }
      if (collides) continue

      placed.push(box)
      seenNames.add(candidate.normalizedName)

      const span = document.createElement('span')
      span.className = `campus-map__label ${candidate.className}`
      span.style.left = `${Math.round(pt.x)}px`
      span.style.top = `${Math.round(pt.y)}px`
      span.textContent = candidate.name
      fragment.appendChild(span)
    }

    container.replaceChildren(fragment)
  }, [])

  const fitCampusBounds = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    const size = map.getSize()
    if (size.x === 0 || size.y === 0) return

    const targetBounds = toLeafletBounds(boundsRef.current)
    map.fitBounds(targetBounds, {
      padding: expandedRef.current ? [40, 40] : [16, 16],
      animate: false,
      maxZoom: 16,
    })
    fittedTokenRef.current = roundTokenRef.current
    renderLabels()
  }, [renderLabels])

  const attemptPlacePin = useCallback((point: Point) => {
    if (phaseRef.current !== 'guessing') return
    if (!isPointInBounds(point, boundsRef.current)) {
      onPinRejectedRef.current?.('Place your pin inside the UC Davis map boundary.')
      return
    }
    onPinChangeRef.current(point)
  }, [])

  const loadGeoJson = useCallback(
    async (signal: AbortSignal) => {
      if (activeLoadIdRef.current !== null || geojsonLoadedRef.current) return
      const loadId = (loadSeqRef.current += 1)
      activeLoadIdRef.current = loadId
      geojsonFailedRef.current = false
      setIsLoading(true)

      signal.addEventListener(
        'abort',
        () => {
          if (activeLoadIdRef.current === loadId) {
            activeLoadIdRef.current = null
          }
        },
        { once: true },
      )

      try {
        const res = await fetch(GEOJSON_URL, { signal })
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading campus basemap`)
        }
        const parsed: unknown = await res.json()
        if (!isMapFeatureCollection(parsed)) {
          throw new Error('Invalid campus basemap GeoJSON format')
        }

        if (signal.aborted || !mapRef.current || !baseLayerGroupRef.current) return

        const group = baseLayerGroupRef.current
        group.clearLayers()

        const renderer =
          canvasRendererRef.current ?? L.canvas({ padding: 0.5 })
        canvasRendererRef.current = renderer
        const roadCasings: L.Layer[] = []
        const mainLayers: L.Layer[] = []

        for (const feature of parsed.features) {
          const { layer } = feature.properties
          if (layer === 'landmark') continue

          const geom = feature.geometry
          if (geom.type === 'LineString') {
            const latLngs = geom.coordinates.map(([lng, lat]) => L.latLng(lat, lng))
            const casingStyle = getRoadCasingStyle(feature)
            if (casingStyle) {
              roadCasings.push(L.polyline(latLngs, { ...casingStyle, renderer }))
            }
            mainLayers.push(L.polyline(latLngs, { ...getFeatureStyle(feature), renderer }))
          } else if (geom.type === 'Polygon') {
            const rings = geom.coordinates.map((ring) =>
              ring.map(([lng, lat]) => L.latLng(lat, lng)),
            )
            mainLayers.push(L.polygon(rings, { ...getFeatureStyle(feature), renderer }))
          }
        }

        // Draw casings right before road fills so painter's order stays crisp
        for (const casing of roadCasings) {
          group.addLayer(casing)
        }
        for (const layer of mainLayers) {
          group.addLayer(layer)
        }

        candidatesRef.current = buildLabelCandidates(parsed)
        geojsonLoadedRef.current = true
        setIsLoading(false)

        if (fittedTokenRef.current !== roundTokenRef.current) {
          fitCampusBounds()
        } else {
          renderLabels()
        }

        if (readyTokenRef.current !== roundTokenRef.current) {
          readyTokenRef.current = roundTokenRef.current
          onReadyRef.current(roundTokenRef.current)
        }
      } catch (err) {
        if (signal.aborted) return
        geojsonFailedRef.current = true
        setIsLoading(false)
        const message =
          err instanceof Error && err.message
            ? `Unable to load campus map (${err.message}). Please retry.`
            : 'Unable to load campus map. Please retry.'
        onErrorRef.current(roundTokenRef.current, {
          code: 'map_load',
          message,
          retryable: true,
        })
      } finally {
        if (activeLoadIdRef.current === loadId) {
          activeLoadIdRef.current = null
        }
      }
    },
    [fitCampusBounds, renderLabels],
  )

  const fitRevealBounds = useCallback((map: L.Map) => {
    const activeReveal = revealResultRef.current
    if (!showsResult(phaseRef.current) || !activeReveal) return

    const el = map.getContainer()
    const frame = el.getBoundingClientRect()
    if (!frame.width || !frame.height) return

    const expanded = expandedRef.current
    const recap = phaseRef.current === 'recap'
    const root = el.closest('main')
    const panel = root?.querySelector(recap ? '.recap-panel' : '.reveal-panel')?.getBoundingClientRect()
    const story = root?.querySelector('.recap-story')?.getBoundingClientRect()
    const desktopRecap = recap && window.innerWidth > 760
    const coveredRight = desktopRecap && panel ? Math.max(0, frame.right - panel.left) : 0
    const bottomPanel = desktopRecap ? story : recap ? undefined : panel
    const coveredBottom = expanded && bottomPanel ? Math.max(0, frame.bottom - bottomPanel.top) : 0
    el.parentElement?.style.setProperty('--result-tray', `${recap ? 0 : coveredBottom}px`)

    const start = L.latLng(activeReveal.startPoint)
    const guess = activeReveal.guessPoint
    const pair = guess && leafletDistanceMeters(guess, activeReveal.startPoint) > COINCIDENT_THRESHOLD_METERS
    const target = L.latLngBounds([start, pair ? L.latLng(guess) : start])
    const top = expanded && (!recap || desktopRecap) ? 138 : 66
    const bottom = coveredBottom + 54
    map.fitBounds(target, {
      paddingTopLeft: [expanded ? 105 : 65, Math.min(top, frame.height * 0.4)],
      paddingBottomRight: [coveredRight + 64, Math.min(bottom, frame.height * 0.55)],
      maxZoom: pair ? REVEAL_MAX_ZOOM : 17,
      animate: false,
    })
  }, [])

  // Mount single Leaflet map instance once
  useEffect(() => {
    const el = mapElRef.current
    if (!el) return

    const initialBounds = toLeafletBounds(boundsRef.current)
    const renderer = L.canvas({ padding: 0.5 })
    canvasRendererRef.current = renderer
    const map = L.map(el, {
      preferCanvas: true,
      renderer,
      zoomControl: true,
      attributionControl: false,
      minZoom: DEFAULT_MIN_ZOOM,
      maxZoom: DEFAULT_MAX_ZOOM,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 120,
      wheelDebounceTime: 20,
      inertia: true,
      inertiaDeceleration: 3000,
      easeLinearity: 0.25,
      maxBounds: initialBounds.pad(0.18),
      maxBoundsViscosity: 0.85,
      worldCopyJump: false,
      keyboard: false,
    })

    const baseGroup = L.layerGroup().addTo(map)
    const revealGroup = L.layerGroup().addTo(map)

    mapRef.current = map
    baseLayerGroupRef.current = baseGroup
    revealLayerGroupRef.current = revealGroup

    if (el.clientWidth > 0 && el.clientHeight > 0) {
      map.fitBounds(initialBounds, { padding: [16, 16], animate: false, maxZoom: 16 })
      fittedTokenRef.current = roundTokenRef.current
    } else {
      map.setView(initialBounds.getCenter(), DEFAULT_MIN_ZOOM, { animate: false })
    }

    const handleDragStart = () => {
      draggingRef.current = true
    }
    const handleDragEnd = () => {
      window.setTimeout(() => {
        draggingRef.current = false
      }, 0)
    }
    const handleClick = (ev: L.LeafletMouseEvent) => {
      if (draggingRef.current) return
      if (phaseRef.current !== 'guessing') return
      const originalTarget = ev.originalEvent.target
      if (
        originalTarget instanceof Element &&
        (originalTarget.closest('.leaflet-control') ||
          originalTarget.closest('.campus-map__attribution') ||
          originalTarget.closest('.campus-map__center-pin-btn'))
      ) {
        return
      }
      attemptPlacePin({ lat: ev.latlng.lat, lng: ev.latlng.lng })
    }

    const handleViewChange = () => {
      if (labelRafRef.current !== null) return
      labelRafRef.current = window.requestAnimationFrame(() => {
        labelRafRef.current = null
        renderLabels()
      })
    }

    map.on('dragstart', handleDragStart)
    map.on('dragend', handleDragEnd)
    map.on('click', handleClick)
    map.on('move', handleViewChange)
    map.on('zoom', handleViewChange)
    map.on('moveend', handleViewChange)
    map.on('zoomend', handleViewChange)
    map.on('resize', handleViewChange)

    const abortController = new AbortController()
    void loadGeoJson(abortController.signal)

    return () => {
      abortController.abort()
      if (labelRafRef.current !== null) {
        window.cancelAnimationFrame(labelRafRef.current)
        labelRafRef.current = null
      }
      map.off('dragstart', handleDragStart)
      map.off('dragend', handleDragEnd)
      map.off('click', handleClick)
      map.off('move', handleViewChange)
      map.off('zoom', handleViewChange)
      map.off('moveend', handleViewChange)
      map.off('zoomend', handleViewChange)
      map.off('resize', handleViewChange)
      map.stop()
      map.remove()
      mapRef.current = null
      baseLayerGroupRef.current = null
      revealLayerGroupRef.current = null
      guessMarkerRef.current = null
      canvasRendererRef.current = null
    }
  }, [attemptPlacePin, loadGeoJson, renderLabels])

  // Keep maxBounds synced with validated catalog bounds
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // A completed result near the campus edge must still fit beside the score panel.
    map.setMaxBounds(toLeafletBounds(bounds).pad(showsResult(phase) ? 2 : 0.18))
  }, [bounds, phase])

  // Reset viewport per new roundToken (never centers on any answer) & notify ready
  useEffect(() => {
    if (!mapRef.current) return

    if (fittedTokenRef.current !== roundToken) {
      fitCampusBounds()
    }

    if (geojsonLoadedRef.current && readyTokenRef.current !== roundToken) {
      readyTokenRef.current = roundToken
      onReadyRef.current(roundToken)
    } else if (geojsonFailedRef.current && activeLoadIdRef.current === null) {
      const controller = new AbortController()
      void loadGeoJson(controller.signal)
      return () => controller.abort()
    }
    return undefined
  }, [fitCampusBounds, loadGeoJson, roundToken])

  // ResizeObserver + expanded toggle preserving exact center & zoom
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return

    const invalidatePreservingView = () => {
      const map = mapRef.current
      if (!map) return
      const center = map.getCenter()
      const zoom = map.getZoom()
      map.invalidateSize({ animate: false })
      if (showsResult(phaseRef.current)) {
        fitRevealBounds(map)
        renderLabels()
      } else if (fittedTokenRef.current !== roundTokenRef.current) {
        fitCampusBounds()
      } else {
        map.setView(center, zoom, { animate: false })
        renderLabels()
      }
    }

    const observer = new ResizeObserver(() => {
      invalidatePreservingView()
    })
    observer.observe(wrapper)
    if (showsResult(phase) && expanded) {
      const overlays = wrapper.closest('main')?.querySelectorAll('.reveal-panel, .recap-panel, .recap-story')
      overlays?.forEach((element) => observer.observe(element))
    }

    return () => {
      observer.disconnect()
    }
  }, [fitCampusBounds, fitRevealBounds, renderLabels, expanded, phase])

  useEffect(() => {
    if (prevExpandedRef.current === expanded) return
    prevExpandedRef.current = expanded

    const map = mapRef.current
    if (!map) return
    const initialCenter = map.getCenter()
    const initialZoom = map.getZoom()
    let userMoved = false
    let isProgrammatic = false

    const handleUserMove = () => {
      if (!isProgrammatic) {
        userMoved = true
      }
    }
    map.on('movestart', handleUserMove)
    map.on('zoomstart', handleUserMove)

    const applyView = (isFollowup: boolean) => {
      isProgrammatic = true
      try {
        map.invalidateSize({ animate: false })
        if (showsResult(phaseRef.current) && !userMoved) {
          fitRevealBounds(map)
        } else if (!isFollowup) {
          const targetCenter = userMoved ? map.getCenter() : initialCenter
          const targetZoom = userMoved ? map.getZoom() : initialZoom
          map.setView(targetCenter, targetZoom, { animate: false })
        } else if (!userMoved) {
          map.setView(map.getCenter(), map.getZoom(), { animate: false })
        }
        renderLabels()
      } finally {
        isProgrammatic = false
      }
    }

    const raf1 = window.requestAnimationFrame(() => applyView(false))
    const timer = window.setTimeout(() => applyView(true), 180)

    return () => {
      map.off('movestart', handleUserMove)
      map.off('zoomstart', handleUserMove)
      window.cancelAnimationFrame(raf1)
      window.clearTimeout(timer)
    }
  }, [expanded, fitRevealBounds, renderLabels])

  // Escape closes expanded map and restores focus to expandButtonRef
  useEffect(() => {
    if (!expanded || phase === 'recap') return
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        onToggleExpandedRef.current(false)
        window.requestAnimationFrame(() => {
          expandButtonRef?.current?.focus()
        })
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [expanded, expandButtonRef, phase])

  // Guessing pin marker (hidden during reveal so reveal markers own the display)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const shouldShowGuessPin = phase === 'guessing' && guessPoint !== null
    if (!shouldShowGuessPin) {
      if (guessMarkerRef.current) {
        guessMarkerRef.current.remove()
        guessMarkerRef.current = null
      }
      return
    }

    const latLng = L.latLng(guessPoint.lat, guessPoint.lng)
    if (guessMarkerRef.current) {
      guessMarkerRef.current.setLatLng(latLng)
    } else {
      guessMarkerRef.current = L.marker(latLng, {
        icon: createPinIcon('you', 'You'),
        interactive: false,
        keyboard: false,
        zIndexOffset: 600,
      }).addTo(map)
    }
  }, [guessPoint, phase])

  // Only completed rounds may draw an answer.
  useEffect(() => {
    const map = mapRef.current
    const revealGroup = revealLayerGroupRef.current
    if (!map || !revealGroup) return

    revealGroup.clearLayers()

    if (isLoading || !showsResult(phase) || revealResult === null) {
      return
    }

    const startLatLng = L.latLng(revealResult.startPoint.lat, revealResult.startPoint.lng)
    const revealedGuess = revealResult.guessPoint

    if (revealedGuess !== null) {
      const guessLatLng = L.latLng(revealedGuess.lat, revealedGuess.lng)
      const dist = leafletDistanceMeters(revealedGuess, revealResult.startPoint)

      if (dist <= COINCIDENT_THRESHOLD_METERS) {
        L.marker(startLatLng, {
          icon: createPinIcon('combined', 'You & Start'),
          interactive: false,
          keyboard: false,
          zIndexOffset: 800,
        }).addTo(revealGroup)
      } else {
        L.polyline([guessLatLng, startLatLng], {
          color: '#1e293b',
          weight: 2.5,
          opacity: 0.85,
          dashArray: '6 6',
          interactive: false,
        }).addTo(revealGroup)

        L.marker(guessLatLng, {
          icon: createPinIcon('you', 'Your guess'),
          interactive: false,
          keyboard: false,
          zIndexOffset: 700,
        }).addTo(revealGroup)

        L.marker(startLatLng, {
          icon: createPinIcon('start', 'Actual location'),
          interactive: false,
          keyboard: false,
          zIndexOffset: 800,
        }).addTo(revealGroup)
      }
    } else {
      L.marker(startLatLng, {
        icon: createPinIcon('start', 'Actual location'),
        interactive: false,
        keyboard: false,
        zIndexOffset: 800,
      }).addTo(revealGroup)
    }

    map.invalidateSize({ animate: false })
    fitRevealBounds(map)
    renderLabels()
  }, [isLoading, phase, revealResult, fitRevealBounds, renderLabels])

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const map = mapRef.current
    if (!map) return
    if (ev.target !== wrapperRef.current) return

    const animate = !isReducedMotion()
    switch (ev.key) {
      case 'ArrowUp':
        ev.preventDefault()
        map.panBy([0, -KEYBOARD_PAN_PIXELS], { animate })
        break
      case 'ArrowDown':
        ev.preventDefault()
        map.panBy([0, KEYBOARD_PAN_PIXELS], { animate })
        break
      case 'ArrowLeft':
        ev.preventDefault()
        map.panBy([-KEYBOARD_PAN_PIXELS, 0], { animate })
        break
      case 'ArrowRight':
        ev.preventDefault()
        map.panBy([KEYBOARD_PAN_PIXELS, 0], { animate })
        break
      case '+':
      case '=':
        ev.preventDefault()
        map.zoomIn()
        break
      case '-':
      case '_':
        ev.preventDefault()
        map.zoomOut()
        break
      case 'Enter':
        if (phase === 'guessing') {
          ev.preventDefault()
          const c = map.getCenter()
          attemptPlacePin({ lat: c.lat, lng: c.lng })
        }
        break
      default:
        break
    }
  }

  const handlePinCenterClick = (ev: React.MouseEvent<HTMLButtonElement>) => {
    ev.stopPropagation()
    const map = mapRef.current
    if (!map) return
    const c = map.getCenter()
    attemptPlacePin({ lat: c.lat, lng: c.lng })
  }

  const wrapperClasses = [
    'campus-map',
    expanded ? 'campus-map--expanded' : 'campus-map--compact',
    `campus-map--${phase}`,
    isFocused ? 'campus-map--focused' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      ref={wrapperRef}
      className={wrapperClasses}
      role="region"
      aria-label="UC Davis campus map"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onFocus={() => setIsFocused(true)}
      onBlur={(ev) => {
        if (!wrapperRef.current?.contains(ev.relatedTarget)) {
          setIsFocused(false)
        }
      }}
    >
      <div ref={mapElRef} className="campus-map__canvas" />

      <div ref={labelsElRef} className="campus-map__labels" aria-hidden="true" />

      {phase === 'guessing' && (
        <>
          <div className="campus-map__crosshair" aria-hidden="true" />
          <button
            type="button"
            className="campus-map__center-pin-btn"
            onClick={handlePinCenterClick}
          >
            Pin map center
          </button>
        </>
      )}

      {isLoading && (
        <div className="campus-map__loading" role="status" aria-live="polite">
          Loading campus map…
        </div>
      )}

      <div className="campus-map__attribution">
        <span>
          ©{' '}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenStreetMap
          </a>{' '}
          contributors (ODbL) · Local vector basemap
        </span>
      </div>
    </div>
  )
}
