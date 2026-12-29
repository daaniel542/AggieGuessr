import {
  DAILY_ROUND_COUNT,
  type DailySafeAsset,
  type DailySafeMedia,
  type DailySafeRound,
  type DailySafeWalkNode,
  type DailySafeWalkNodeLink,
} from '../../../shared/daily.ts'
import type { StoredDailyChallenge, StoredRoundRecord } from './types.ts'

const FORBIDDEN_KEYS = new Set([
  'camera',
  'startPoint',
  'revealNote',
  'sourceUrl',
  'lat',
  'lng',
  'latitude',
  'longitude',
  'coords',
  'coordinates',
  'geotag',
  'exif',
  'gps',
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectRoundAssetIds(round: DailySafeRound): string[] {
  if (round.kind === 'photo') {
    return [round.assetId]
  }
  const ids = new Set<string>()
  ids.add(round.fallbackAssetId)
  for (const node of round.nodes) {
    ids.add(node.sphereAssetId)
  }
  return Array.from(ids)
}

function cloneSafeLink(link: DailySafeWalkNodeLink): DailySafeWalkNodeLink {
  return {
    targetNodeId: link.targetNodeId,
    yaw: link.yaw,
    pitch: link.pitch,
    arrivalYaw: link.arrivalYaw,
    label: link.label,
  }
}

function cloneSafeNode(node: DailySafeWalkNode): DailySafeWalkNode {
  return {
    id: node.id,
    sphereAssetId: node.sphereAssetId,
    links: node.links.map(cloneSafeLink),
  }
}

function cloneSafeRound(round: DailySafeRound): DailySafeRound {
  if (round.kind === 'photo') {
    return {
      kind: 'photo',
      id: round.id,
      assetId: round.assetId,
    }
  }
  return {
    kind: 'walk',
    id: round.id,
    startNodeId: round.startNodeId,
    initialYaw: round.initialYaw,
    initialPitch: round.initialPitch,
    fallbackAssetId: round.fallbackAssetId,
    nodes: round.nodes.map(cloneSafeNode),
  }
}

function cloneSafeAsset(
  asset: DailySafeAsset,
  includeSourceUrl: boolean,
): DailySafeAsset {
  return {
    id: asset.id,
    url: asset.url,
    kind: asset.kind,
    width: asset.width,
    height: asset.height,
    alt: asset.alt,
    credit: {
      ...(includeSourceUrl && asset.credit.sourceUrl !== undefined
        ? { sourceUrl: asset.credit.sourceUrl }
        : {}),
      creator: asset.credit.creator,
      license: asset.credit.license,
      ...(asset.credit.licenseUrl !== undefined
        ? { licenseUrl: asset.credit.licenseUrl }
        : {}),
      edits: asset.credit.edits,
      verifiedAt: asset.credit.verifiedAt,
    },
  }
}

function projectRoundMedia(
  challenge: StoredDailyChallenge,
  index: number,
  includeSourceUrl: boolean,
): DailySafeMedia {
  const record = getRoundPrivateData(challenge, index)
  const safeRound = cloneSafeRound(record.safeRound)
  const neededAssetIds = collectRoundAssetIds(safeRound)
  const assets: Record<string, DailySafeAsset> = {}

  for (const assetId of neededAssetIds) {
    const asset = challenge.assets[assetId]
    if (!asset) {
      throw new Error(
        `Challenge "${challenge.day}" round ${index} ("${record.roundId}") references missing asset "${assetId}"`,
      )
    }
    assets[assetId] = cloneSafeAsset(asset, includeSourceUrl)
  }

  return {
    roundId: record.roundId,
    roundNumber: index + 1,
    round: safeRound,
    assets,
  }
}

/**
 * Returns the private stored round record (including `startPoint`, `label`,
 * and `revealNote`) for authoritative server-side scoring and post-guess reveals.
 */
export function getRoundPrivateData(
  challenge: StoredDailyChallenge,
  index: number,
): StoredRoundRecord {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= challenge.rounds.length
  ) {
    throw new RangeError(
      `Round index ${String(index)} out of range (expected 0..${Math.max(0, challenge.rounds.length - 1)})`,
    )
  }
  return challenge.rounds[index]
}

/**
 * Projects a stored daily challenge down to the answer-free media payload for
 * a single round during the guessing phase. Only assets referenced by round
 * `index` are included, and `credit.sourceUrl` is omitted because source URLs
 * often contain landmark names.
 */
export function toSafeMedia(
  challenge: StoredDailyChallenge,
  index: number,
): DailySafeMedia {
  return projectRoundMedia(challenge, index, false)
}

/**
 * Projects a stored daily challenge down to the post-guess reveal media
 * payload for Recap/PhotoInfo attribution. Retains `credit.sourceUrl` while
 * still excluding private coordinates, labels, reveal notes, and other rounds'
 * assets.
 */
export function toRevealMedia(
  challenge: StoredDailyChallenge,
  index: number,
): DailySafeMedia {
  return projectRoundMedia(challenge, index, true)
}

function scanForForbiddenKeys(
  value: unknown,
  path: string,
  allowLabel: boolean,
  visited: WeakSet<object>,
): void {
  if (typeof value !== 'object' || value === null) return
  if (visited.has(value)) return
  visited.add(value)

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const nextAllowLabel = allowLabel || /^round\.nodes\[\d+\]\.links$/.test(path)
      scanForForbiddenKeys(value[i], `${path}[${i}]`, nextAllowLabel, visited)
    }
    return
  }

  if (!isPlainObject(value)) return

  for (const [key, entry] of Object.entries(value)) {
    const entryPath = path ? `${path}.${key}` : key
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(
        `Answer leak detected: forbidden field "${key}" found at "${entryPath}"`,
      )
    }
    if (key === 'label' && !allowLabel) {
      throw new Error(
        `Answer leak detected: forbidden field "label" found at "${entryPath}"`,
      )
    }
    scanForForbiddenKeys(entry, entryPath, false, visited)
  }
}

/**
 * Defensive runtime assertion ensuring a `DailySafeMedia` payload contains no
 * private coordinates, answer labels, reveal notes, or unrelated/future assets.
 */
export function assertNoAnswerLeak(media: DailySafeMedia): void {
  if (!isPlainObject(media)) {
    throw new Error('Answer leak check failed: media must be an object')
  }
  if (
    !Number.isInteger(media.roundNumber) ||
    media.roundNumber < 1 ||
    media.roundNumber > DAILY_ROUND_COUNT
  ) {
    throw new Error(
      `Answer leak check failed: invalid roundNumber ${String(media.roundNumber)}`,
    )
  }
  if (!isPlainObject(media.round) || !isPlainObject(media.assets)) {
    throw new Error('Answer leak check failed: media.round and media.assets must be objects')
  }
  if (media.round.id !== media.roundId) {
    throw new Error(
      `Answer leak check failed: media.round.id "${media.round.id}" does not match media.roundId "${media.roundId}"`,
    )
  }

  scanForForbiddenKeys(media, '', false, new WeakSet<object>())

  const expectedAssetIds = new Set(collectRoundAssetIds(media.round))
  const actualAssetIds = Object.keys(media.assets)

  for (const expectedId of expectedAssetIds) {
    if (!Object.prototype.hasOwnProperty.call(media.assets, expectedId)) {
      throw new Error(
        `Answer leak check failed: missing referenced asset "${expectedId}" for round "${media.roundId}"`,
      )
    }
  }
  for (const actualId of actualAssetIds) {
    if (!expectedAssetIds.has(actualId)) {
      throw new Error(
        `Answer leak detected: unexpected extra/future asset "${actualId}" included in round "${media.roundId}"`,
      )
    }
  }
}
