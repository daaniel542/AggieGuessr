import type { z } from 'zod'
import {
  CatalogSchema,
  type Asset,
  type AssetKind,
  type BuildProfile,
  type Catalog,
  type Round,
  type WalkRound,
} from '../contracts/catalog.ts'
import {
  RELEASE_MIN_PHOTOS,
  RELEASE_MIN_WALKS,
} from '../contracts/game.ts'
import type { Bounds, Point } from '../contracts/geo.ts'

export interface ValidationIssue {
  readonly code: string
  readonly path: string
  readonly message: string
  readonly hint: string
}

export type ValidationResult =
  | { readonly ok: true; readonly catalog: Catalog }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }

export interface ValidateCatalogOptions {
  readonly expectedProfile: BuildProfile
  readonly assetExists?: (url: string) => boolean
  readonly maxAssetBytes?: number
  readonly assetSizeBytes?: (url: string) => number | undefined
}

const EARTH_RADIUS_METERS = 6_371_000
const DUPLICATE_START_THRESHOLD_METERS = 1
const SPHERE_ASPECT_RATIO_TARGET = 2
const SPHERE_ASPECT_RATIO_TOLERANCE = 0.02

const SPOILER_STOPWORDS = new Set([
  'across',
  'along',
  'area',
  'between',
  'bike',
  'building',
  'campus',
  'center',
  'circle',
  'court',
  'crossing',
  'davis',
  'drive',
  'east',
  'edge',
  'entrance',
  'from',
  'hall',
  'lane',
  'loop',
  'near',
  'north',
  'over',
  'park',
  'path',
  'plaza',
  'road',
  'round',
  'side',
  'south',
  'spot',
  'street',
  'toward',
  'view',
  'walk',
  'west',
  'with',
])

function formatZodPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return '(root)'
  let formatted = ''
  for (const segment of path) {
    if (typeof segment === 'number') {
      formatted += `[${segment}]`
    } else {
      const key = String(segment)
      formatted += formatted.length === 0 ? key : `.${key}`
    }
  }
  return formatted
}

function hintForZodIssue(issue: z.core.$ZodIssue): string {
  const path = formatZodPath(issue.path)
  if (path === 'schemaVersion') {
    return 'Set schemaVersion to 1 to match CatalogSchema.'
  }
  if (path.endsWith('.lat') || path.endsWith('.south') || path.endsWith('.north')) {
    return 'Provide a finite WGS84 latitude between -90 and 90 (not longitude).'
  }
  if (path.endsWith('.lng') || path.endsWith('.west') || path.endsWith('.east')) {
    return 'Provide a finite WGS84 longitude between -180 and 180 (not latitude).'
  }
  if (path.includes('.credit.')) {
    return 'Populate every credit field with non-empty source attribution (sourceUrl, creator, license, edits, verifiedAt).'
  }
  if (path === 'rounds') {
    return 'Include at least one valid round object in catalog.rounds.'
  }
  if (issue.code === 'invalid_format') {
    return `Fix the format of "${path}" (e.g. a full https:// URL for URL fields).`
  }
  return `Update "${path}" so it conforms to CatalogSchema.`
}

function haversineMeters(a: Point, b: Point): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const sinDLat = Math.sin(dLat / 2)
  const sinDLng = Math.sin(dLng / 2)
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)))
}

function isStrictlyInsideBounds(point: Point, bounds: Bounds): boolean {
  return (
    point.lat > bounds.south &&
    point.lat < bounds.north &&
    point.lng > bounds.west &&
    point.lng < bounds.east
  )
}

function checkPointInBounds(
  point: Point,
  bounds: Bounds,
  path: string,
  contextLabel: string,
  issues: ValidationIssue[],
): void {
  if (isStrictlyInsideBounds(point, bounds)) return

  const swapped: Point = { lat: point.lng, lng: point.lat }
  const looksSwapped = isStrictlyInsideBounds(swapped, bounds)
  issues.push({
    code: 'POINT_OUT_OF_BOUNDS',
    path,
    message: `${contextLabel} camera { lat: ${point.lat}, lng: ${point.lng} } is not strictly inside catalog bounds (lat (${bounds.south}, ${bounds.north}), lng (${bounds.west}, ${bounds.east})).`,
    hint: looksSwapped
      ? 'Coordinates appear swapped: lat and lng are inverted. Catalog points use WGS84 { lat, lng } (GeoJSON uses [lng, lat]).'
      : 'Verify the camera coordinate against the campus map and confirm lat/lng order (WGS84 { lat, lng }, not [lng, lat]).',
  })
}

function checkCreditFields(
  asset: Asset,
  issues: ValidationIssue[],
): void {
  const fields: ReadonlyArray<readonly [keyof Asset['credit'], string | undefined]> = [
    ['sourceUrl', asset.credit.sourceUrl],
    ['creator', asset.credit.creator],
    ['license', asset.credit.license],
    ['licenseUrl', asset.credit.licenseUrl],
    ['edits', asset.credit.edits],
    ['verifiedAt', asset.credit.verifiedAt],
  ]
  for (const [field, value] of fields) {
    if (value !== undefined && value.trim().length === 0) {
      issues.push({
        code: 'BLANK_CREDIT_FIELD',
        path: `assets.${asset.id}.credit.${field}`,
        message: `Asset "${asset.id}" has a blank/whitespace-only credit field "${field}".`,
        hint: `Provide a non-empty value for assets.${asset.id}.credit.${field}.`,
      })
    }
  }
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function extractDistinctiveTokens(label: string): string[] {
  return normalizeText(label)
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !SPOILER_STOPWORDS.has(token))
}

function getAssetBasename(url: string): string {
  const cleanUrl = url.split('?')[0]?.split('#')[0] ?? url
  const segments = cleanUrl.split('/')
  return segments[segments.length - 1] ?? cleanUrl
}

function checkSpoilerLeak(
  round: Round,
  asset: Asset,
  pathPrefix: string,
): ValidationIssue[] {
  const found: ValidationIssue[] = []
  const normalizedLabel = normalizeText(round.label)
  const distinctiveTokens = extractDistinctiveTokens(round.label)
  if (distinctiveTokens.length === 0 && normalizedLabel.length === 0) return found

  const basename = normalizeText(getAssetBasename(asset.url).replace(/\.[a-z0-9]+$/i, ''))
  const alt = normalizeText(asset.alt)

  const basenameHits = distinctiveTokens.filter((token) =>
    basename.split(/\s+/).includes(token),
  )
  const altHits = distinctiveTokens.filter((token) =>
    alt.split(/\s+/).includes(token),
  )

  const fullLabelInUrl = normalizedLabel.length >= 6 && basename.includes(normalizedLabel)
  const fullLabelInAlt = normalizedLabel.length >= 6 && alt.includes(normalizedLabel)

  if (fullLabelInUrl || basenameHits.length >= 2) {
    found.push({
      code: 'SPOILER_IN_ASSET_URL',
      path: `${pathPrefix}.url`,
      message: `Asset "${asset.id}" filename "${getAssetBasename(asset.url)}" may reveal round "${round.id}" answer "${round.label}" (matched: ${basenameHits.join(', ') || normalizedLabel}).`,
      hint: 'Rename the public media file to an opaque ID (e.g. /media/release/round-01.jpg) so filenames never spoil the answer.',
    })
  }

  if (fullLabelInAlt || altHits.length >= 2) {
    found.push({
      code: 'SPOILER_IN_ASSET_ALT',
      path: `${pathPrefix}.alt`,
      message: `Asset "${asset.id}" alt text may reveal round "${round.id}" answer "${round.label}" (matched: ${altHits.join(', ') || normalizedLabel}).`,
      hint: 'Rewrite alt text to describe visible features without naming the location or landmark.',
    })
  }

  return found
}

/**
 * Returns non-fatal spoiler hygiene warnings for a validated catalog.
 * In release profile, spoiler leaks are enforced as errors by validateCatalogData.
 */
export function findSpoilerWarnings(catalog: Catalog): readonly ValidationIssue[] {
  const warnings: ValidationIssue[] = []
  for (const round of catalog.rounds) {
    if (round.kind === 'photo') {
      const asset = catalog.assets[round.assetId]
      if (asset) {
        warnings.push(...checkSpoilerLeak(round, asset, `assets.${asset.id}`))
      }
    } else {
      const fallback = catalog.assets[round.fallbackAssetId]
      if (fallback) {
        warnings.push(...checkSpoilerLeak(round, fallback, `assets.${fallback.id}`))
      }
      for (const node of round.nodes) {
        const sphere = catalog.assets[node.sphereAssetId]
        if (sphere) {
          warnings.push(...checkSpoilerLeak(round, sphere, `assets.${sphere.id}`))
        }
      }
    }
  }
  return warnings
}

function checkAssetReference(
  catalog: Catalog,
  assetId: string,
  expectedKind: AssetKind,
  refPath: string,
  contextLabel: string,
  options: ValidateCatalogOptions,
  checkedAssetFiles: Set<string>,
  issues: ValidationIssue[],
): Asset | null {
  const asset = catalog.assets[assetId]
  if (!asset) {
    issues.push({
      code: 'MISSING_ASSET',
      path: refPath,
      message: `${contextLabel} references missing asset "${assetId}".`,
      hint: `Add an entry for "${assetId}" (kind: "${expectedKind}") to catalog.assets or update ${refPath}.`,
    })
    return null
  }

  if (asset.kind !== expectedKind) {
    issues.push({
      code: 'WRONG_ASSET_KIND',
      path: refPath,
      message: `${contextLabel} expects asset "${assetId}" to have kind "${expectedKind}", found "${asset.kind}".`,
      hint: `Change assets.${assetId}.kind to "${expectedKind}" or reference an asset of kind "${expectedKind}".`,
    })
  }

  if (!checkedAssetFiles.has(asset.id)) {
    checkedAssetFiles.add(asset.id)
    checkCreditFields(asset, issues)

    if (options.assetExists && !options.assetExists(asset.url)) {
      issues.push({
        code: 'MISSING_MEDIA_FILE',
        path: `assets.${asset.id}.url`,
        message: `Asset "${asset.id}" media file "${asset.url}" was not found.`,
        hint: `Place the file where "${asset.url}" resolves (under public/ for /media/... URLs) or fix the URL.`,
      })
    }

    if (options.maxAssetBytes !== undefined && options.assetSizeBytes) {
      const sizeBytes = options.assetSizeBytes(asset.url)
      if (sizeBytes !== undefined && sizeBytes > options.maxAssetBytes) {
        issues.push({
          code: 'ASSET_TOO_LARGE',
          path: `assets.${asset.id}.url`,
          message: `Asset "${asset.id}" file "${asset.url}" is ${sizeBytes} bytes, exceeding limit ${options.maxAssetBytes} bytes.`,
          hint: 'Compress or resize the exported asset so it stays within the configured byte budget.',
        })
      }
    }
  }

  return asset
}

function validateWalkRound(
  catalog: Catalog,
  round: WalkRound,
  roundIndex: number,
  options: ValidateCatalogOptions,
  checkedAssetFiles: Set<string>,
  issues: ValidationIssue[],
): void {
  const basePath = `rounds[${roundIndex}]`

  if (round.nodes.length < 2) {
    issues.push({
      code: 'WALK_TOO_FEW_NODES',
      path: `${basePath}.nodes`,
      message: `Walk round "${round.id}" has ${round.nodes.length} node(s); at least 2 nodes are required for a navigable route.`,
      hint: `Add at least one connected neighbor node to walk round "${round.id}" so players can move and return.`,
    })
  }

  const nodesById = new Map<string, WalkRound['nodes'][number]>()
  const sphereIds = new Set<string>()

  for (let nodeIndex = 0; nodeIndex < round.nodes.length; nodeIndex += 1) {
    const node = round.nodes[nodeIndex]
    const nodePath = `${basePath}.nodes[${nodeIndex}]`

    if (nodesById.has(node.id)) {
      issues.push({
        code: 'DUPLICATE_NODE_ID',
        path: `${nodePath}.id`,
        message: `Walk round "${round.id}" contains duplicate node ID "${node.id}".`,
        hint: `Assign a unique node ID within walk round "${round.id}".`,
      })
    } else {
      nodesById.set(node.id, node)
    }

    sphereIds.add(node.sphereAssetId)

    const sphereAsset = checkAssetReference(
      catalog,
      node.sphereAssetId,
      'sphere',
      `${nodePath}.sphereAssetId`,
      `Walk round "${round.id}" node "${node.id}"`,
      options,
      checkedAssetFiles,
      issues,
    )

    if (sphereAsset && sphereAsset.kind === 'sphere') {
      const ratio = sphereAsset.width / sphereAsset.height
      const relativeError =
        Math.abs(ratio - SPHERE_ASPECT_RATIO_TARGET) / SPHERE_ASPECT_RATIO_TARGET
      if (relativeError > SPHERE_ASPECT_RATIO_TOLERANCE) {
        issues.push({
          code: 'INVALID_SPHERE_ASPECT_RATIO',
          path: `assets.${sphereAsset.id}`,
          message: `Walk round "${round.id}" node "${node.id}" sphere "${sphereAsset.id}" has dimensions ${sphereAsset.width}x${sphereAsset.height} (ratio ${ratio.toFixed(3)}, expected 2:1 within 2%).`,
          hint: 'Export a full 360x180 equirectangular sphere with 2:1 dimensions (e.g. 4096x2048). Do not stretch a partial panorama.',
        })
      }
      if (catalog.profile === 'release') {
        issues.push(...checkSpoilerLeak(round, sphereAsset, `assets.${sphereAsset.id}`))
      }
    }

    checkPointInBounds(
      node.camera,
      catalog.bounds,
      `${nodePath}.camera`,
      `Walk round "${round.id}" node "${node.id}"`,
      issues,
    )
  }

  const fallbackAsset = checkAssetReference(
    catalog,
    round.fallbackAssetId,
    'photo',
    `${basePath}.fallbackAssetId`,
    `Walk round "${round.id}" fallback`,
    options,
    checkedAssetFiles,
    issues,
  )

  if (fallbackAsset) {
    if (sphereIds.has(round.fallbackAssetId)) {
      issues.push({
        code: 'FALLBACK_REUSES_SPHERE',
        path: `${basePath}.fallbackAssetId`,
        message: `Walk round "${round.id}" fallbackAssetId "${round.fallbackAssetId}" reuses a node sphere asset.`,
        hint: 'Provide a separate flat photo taken from the start position with kind "photo" as fallbackAssetId.',
      })
    }
    if (catalog.profile === 'release') {
      issues.push(...checkSpoilerLeak(round, fallbackAsset, `assets.${fallbackAsset.id}`))
    }
  }

  if (!nodesById.has(round.startNodeId)) {
    issues.push({
      code: 'MISSING_START_NODE',
      path: `${basePath}.startNodeId`,
      message: `Walk round "${round.id}" startNodeId "${round.startNodeId}" does not exist in nodes.`,
      hint: `Set startNodeId to one of: ${Array.from(nodesById.keys()).join(', ') || '(none)'}.`,
    })
  }

  // Build adjacency map of valid, non-self edges
  const adjacency = new Map<string, Set<string>>()
  for (const nodeId of nodesById.keys()) {
    adjacency.set(nodeId, new Set<string>())
  }

  for (let nodeIndex = 0; nodeIndex < round.nodes.length; nodeIndex += 1) {
    const node = round.nodes[nodeIndex]
    const nodePath = `${basePath}.nodes[${nodeIndex}]`

    for (let linkIndex = 0; linkIndex < node.links.length; linkIndex += 1) {
      const link = node.links[linkIndex]
      const linkPath = `${nodePath}.links[${linkIndex}]`

      if (link.label.trim().length === 0) {
        issues.push({
          code: 'BLANK_LINK_LABEL',
          path: `${linkPath}.label`,
          message: `Walk round "${round.id}" node "${node.id}" link #${linkIndex} has a blank label.`,
          hint: 'Provide a neutral accessible label describing the direction (e.g. "Step forward along path").',
        })
      }

      if (link.targetNodeId === node.id) {
        issues.push({
          code: 'SELF_LINK',
          path: `${linkPath}.targetNodeId`,
          message: `Walk round "${round.id}" node "${node.id}" links to itself ("${link.targetNodeId}").`,
          hint: `Point targetNodeId to a different node in walk round "${round.id}" or remove the link.`,
        })
        continue
      }

      if (!nodesById.has(link.targetNodeId)) {
        issues.push({
          code: 'DANGLING_LINK',
          path: `${linkPath}.targetNodeId`,
          message: `Walk round "${round.id}" node "${node.id}" links to unknown node "${link.targetNodeId}".`,
          hint: `Change targetNodeId to an existing node in walk round "${round.id}": ${Array.from(nodesById.keys()).join(', ')}.`,
        })
        continue
      }

      adjacency.get(node.id)?.add(link.targetNodeId)
    }
  }

  const bfsReachable = (fromId: string): Set<string> => {
    const visited = new Set<string>()
    if (!nodesById.has(fromId)) return visited
    const queue: string[] = [fromId]
    visited.add(fromId)
    while (queue.length > 0) {
      const current = queue.shift()
      if (current === undefined) break
      const neighbors = adjacency.get(current)
      if (!neighbors) continue
      for (const next of neighbors) {
        if (!visited.has(next)) {
          visited.add(next)
          queue.push(next)
        }
      }
    }
    return visited
  }

  // Reachability from startNodeId
  if (nodesById.has(round.startNodeId)) {
    const reachableFromStart = bfsReachable(round.startNodeId)
    for (const nodeId of nodesById.keys()) {
      if (!reachableFromStart.has(nodeId)) {
        issues.push({
          code: 'UNREACHABLE_NODE',
          path: `${basePath}.nodes`,
          message: `Walk round "${round.id}" node "${nodeId}" is not reachable from startNodeId "${round.startNodeId}".`,
          hint: `Add a directed link path from "${round.startNodeId}" to "${nodeId}" or remove the disconnected node.`,
        })
      }
    }
  }

  // Return path to startNodeId and reverse edge check for every valid link
  const canReachCache = new Map<string, Set<string>>()
  const getReachable = (fromId: string): Set<string> => {
    const cached = canReachCache.get(fromId)
    if (cached) return cached
    const computed = bfsReachable(fromId)
    canReachCache.set(fromId, computed)
    return computed
  }

  for (let nodeIndex = 0; nodeIndex < round.nodes.length; nodeIndex += 1) {
    const node = round.nodes[nodeIndex]
    const nodePath = `${basePath}.nodes[${nodeIndex}]`

    for (let linkIndex = 0; linkIndex < node.links.length; linkIndex += 1) {
      const link = node.links[linkIndex]
      const linkPath = `${nodePath}.links[${linkIndex}]`

      if (link.targetNodeId === node.id || !nodesById.has(link.targetNodeId)) {
        continue
      }

      if (nodesById.has(round.startNodeId)) {
        const reachableFromTarget = getReachable(link.targetNodeId)
        if (!reachableFromTarget.has(round.startNodeId)) {
          issues.push({
            code: 'MISSING_RETURN_PATH',
            path: `${linkPath}.targetNodeId`,
            message: `Walk round "${round.id}" link "${node.id}" -> "${link.targetNodeId}" has no return path back to startNodeId "${round.startNodeId}".`,
            hint: `Add directed links from "${link.targetNodeId}" so players can return to "${round.startNodeId}".`,
          })
        }
      }

      const reverseNeighbors = adjacency.get(link.targetNodeId)
      if (!reverseNeighbors?.has(node.id)) {
        issues.push({
          code: 'ONE_WAY_LINK',
          path: `${linkPath}.targetNodeId`,
          message: `Walk round "${round.id}" link "${node.id}" -> "${link.targetNodeId}" is one-way (no reverse link "${link.targetNodeId}" -> "${node.id}").`,
          hint: `Add a matching reverse link on node "${link.targetNodeId}" targeting "${node.id}" with its own measured yaw, pitch, and arrivalYaw.`,
        })
      }
    }
  }
}

export function validateCatalogData(
  raw: unknown,
  options: ValidateCatalogOptions,
): ValidationResult {
  const parsed = CatalogSchema.safeParse(raw)
  if (!parsed.success) {
    const issues: ValidationIssue[] = parsed.error.issues.map((issue) => ({
      code: 'SCHEMA_ERROR',
      path: formatZodPath(issue.path),
      message: issue.message,
      hint: hintForZodIssue(issue),
    }))
    return { ok: false, issues }
  }

  const catalog = parsed.data
  const issues: ValidationIssue[] = []
  const checkedAssetFiles = new Set<string>()

  // Profile check
  if (catalog.profile !== options.expectedProfile) {
    issues.push({
      code: 'PROFILE_MISMATCH',
      path: 'profile',
      message: `Catalog profile is "${catalog.profile}", expected "${options.expectedProfile}".`,
      hint: `Load the "${options.expectedProfile}" catalog file or update catalog.profile to "${options.expectedProfile}".`,
    })
  }

  // Asset key === asset.id invariant
  for (const [assetKey, asset] of Object.entries(catalog.assets)) {
    if (assetKey !== asset.id) {
      issues.push({
        code: 'ASSET_ID_MISMATCH',
        path: `assets.${assetKey}.id`,
        message: `Asset record key "${assetKey}" does not match asset.id "${asset.id}".`,
        hint: `Set assets.${assetKey}.id to "${assetKey}" or rename the registry key to "${asset.id}".`,
      })
    }
  }

  // Inventory count checks
  const photoCount = catalog.rounds.filter((r) => r.kind === 'photo').length
  const walkCount = catalog.rounds.filter((r) => r.kind === 'walk').length

  if (options.expectedProfile === 'release') {
    if (photoCount < RELEASE_MIN_PHOTOS) {
      issues.push({
        code: 'INSUFFICIENT_PHOTO_ROUNDS',
        path: 'rounds',
        message: `Release catalog has ${photoCount} photo round(s), expected at least ${RELEASE_MIN_PHOTOS}.`,
        hint: `Add ${RELEASE_MIN_PHOTOS - photoCount} more reviewed photo round(s) before publishing a release build.`,
      })
    }
    if (walkCount < RELEASE_MIN_WALKS) {
      issues.push({
        code: 'INSUFFICIENT_WALK_ROUNDS',
        path: 'rounds',
        message: `Release catalog has ${walkCount} walk round(s), expected at least ${RELEASE_MIN_WALKS}.`,
        hint: `Add ${RELEASE_MIN_WALKS - walkCount} more reviewed walk round(s) before publishing a release build.`,
      })
    }
  } else if (catalog.rounds.length < 1) {
    issues.push({
      code: 'INSUFFICIENT_ROUNDS',
      path: 'rounds',
      message: 'Fixture catalog must contain at least 1 round.',
      hint: 'Add a playable photo or walk round to catalog.rounds.',
    })
  }

  // Collect round-referenced asset IDs to ensure homepageCoverAssetId is distinct
  const roundAssetIds = new Set<string>()
  for (const round of catalog.rounds) {
    if (round.kind === 'photo') {
      roundAssetIds.add(round.assetId)
    } else {
      roundAssetIds.add(round.fallbackAssetId)
      for (const node of round.nodes) {
        roundAssetIds.add(node.sphereAssetId)
      }
    }
  }

  // Homepage cover asset checks
  checkAssetReference(
    catalog,
    catalog.homepageCoverAssetId,
    'cover',
    'homepageCoverAssetId',
    'Homepage cover',
    options,
    checkedAssetFiles,
    issues,
  )

  if (roundAssetIds.has(catalog.homepageCoverAssetId)) {
    issues.push({
      code: 'COVER_REUSES_ROUND_ASSET',
      path: 'homepageCoverAssetId',
      message: `Homepage cover asset "${catalog.homepageCoverAssetId}" is also used by a playable round.`,
      hint: 'Assign a distinct campus image (kind: "cover") so the homepage never spoils a playable round.',
    })
  }

  // Unique round IDs, per-round checks, and start point collection
  const seenRoundIds = new Set<string>()
  const roundStarts: Array<{ roundId: string; index: number; point: Point }> = []

  for (let i = 0; i < catalog.rounds.length; i += 1) {
    const round = catalog.rounds[i]
    const roundPath = `rounds[${i}]`

    if (seenRoundIds.has(round.id)) {
      issues.push({
        code: 'DUPLICATE_ROUND_ID',
        path: `${roundPath}.id`,
        message: `Duplicate round ID "${round.id}".`,
        hint: `Assign a unique ID to rounds[${i}] (e.g. "${round.id}-${i + 1}").`,
      })
    } else {
      seenRoundIds.add(round.id)
    }

    if (round.kind === 'photo') {
      const photoAsset = checkAssetReference(
        catalog,
        round.assetId,
        'photo',
        `${roundPath}.assetId`,
        `Photo round "${round.id}"`,
        options,
        checkedAssetFiles,
        issues,
      )
      if (photoAsset && catalog.profile === 'release') {
        issues.push(...checkSpoilerLeak(round, photoAsset, `assets.${photoAsset.id}`))
      }
      checkPointInBounds(
        round.camera,
        catalog.bounds,
        `${roundPath}.camera`,
        `Photo round "${round.id}"`,
        issues,
      )
      roundStarts.push({ roundId: round.id, index: i, point: round.camera })
    } else {
      validateWalkRound(catalog, round, i, options, checkedAssetFiles, issues)
      const startNode = round.nodes.find((n) => n.id === round.startNodeId)
      if (startNode) {
        roundStarts.push({ roundId: round.id, index: i, point: startNode.camera })
      }
    }
  }

  // Duplicate start coordinates check (within 1 meter across distinct rounds)
  for (let i = 0; i < roundStarts.length; i += 1) {
    for (let j = i + 1; j < roundStarts.length; j += 1) {
      const a = roundStarts[i]
      const b = roundStarts[j]
      if (a.roundId === b.roundId) continue
      const distance = haversineMeters(a.point, b.point)
      if (distance < DUPLICATE_START_THRESHOLD_METERS) {
        issues.push({
          code: 'DUPLICATE_START_COORDINATES',
          path: `rounds[${b.index}]`,
          message: `Rounds "${a.roundId}" and "${b.roundId}" have start coordinates only ${distance.toFixed(2)} m apart (minimum separation is ${DUPLICATE_START_THRESHOLD_METERS} m).`,
          hint: 'Each playable round must start from a distinct camera location. Replace or remove the duplicate start.',
        })
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues }
  }

  return { ok: true, catalog }
}
