import { z } from 'zod'
import type { Point } from './geo'

export const BuildProfileSchema = z.enum(['fixture', 'release'])
export type BuildProfile = z.infer<typeof BuildProfileSchema>

export const PointSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
})

export const BoundsSchema = z
  .object({
    south: z.number().finite().min(-90).max(90),
    west: z.number().finite().min(-180).max(180),
    north: z.number().finite().min(-90).max(90),
    east: z.number().finite().min(-180).max(180),
  })
  .refine((b) => b.south < b.north && b.west < b.east, {
    message: 'Bounds must satisfy south < north and west < east',
  })

export const CreditSchema = z.object({
  sourceUrl: z.url({ protocol: /^https?$/ }),
  creator: z.string().min(1),
  license: z.string().min(1),
  licenseUrl: z.url({ protocol: /^https?$/ }).optional(),
  edits: z.string().min(1),
  verifiedAt: z.string().min(1),
})
export type Credit = z.infer<typeof CreditSchema>

export const AssetKindSchema = z.enum(['photo', 'sphere', 'cover'])
export type AssetKind = z.infer<typeof AssetKindSchema>

export const AssetSchema = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  kind: AssetKindSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  alt: z.string().min(1),
  credit: CreditSchema,
})
export type Asset = z.infer<typeof AssetSchema>

export const PhotoRoundSchema = z.object({
  kind: z.literal('photo'),
  id: z.string().min(1),
  label: z.string().min(1),
  revealNote: z.string().min(1).optional(),
  assetId: z.string().min(1),
  camera: PointSchema,
})
export type PhotoRound = z.infer<typeof PhotoRoundSchema>

export const WalkNodeLinkSchema = z.object({
  targetNodeId: z.string().min(1),
  yaw: z.number().finite().min(-180).max(180),
  pitch: z.number().finite().min(-90).max(90),
  arrivalYaw: z.number().finite().min(-180).max(180),
  label: z.string().min(1),
})
export type WalkNodeLink = z.infer<typeof WalkNodeLinkSchema>

export const WalkNodeSchema = z.object({
  id: z.string().min(1),
  sphereAssetId: z.string().min(1),
  camera: PointSchema,
  links: z.array(WalkNodeLinkSchema),
})
export type WalkNode = z.infer<typeof WalkNodeSchema>

export const WalkRoundSchema = z.object({
  kind: z.literal('walk'),
  id: z.string().min(1),
  label: z.string().min(1),
  revealNote: z.string().min(1).optional(),
  startNodeId: z.string().min(1),
  initialYaw: z.number().finite().min(-180).max(180),
  initialPitch: z.number().finite().min(-90).max(90),
  fallbackAssetId: z.string().min(1),
  nodes: z.array(WalkNodeSchema).min(1),
})
export type WalkRound = z.infer<typeof WalkRoundSchema>

export const RoundSchema = z.discriminatedUnion('kind', [
  PhotoRoundSchema,
  WalkRoundSchema,
])
export type Round = z.infer<typeof RoundSchema>

export const CatalogSchema = z.object({
  schemaVersion: z.literal(1),
  profile: BuildProfileSchema,
  revision: z.string().min(1),
  mapRevision: z.string().min(1),
  bounds: BoundsSchema,
  homepageCoverAssetId: z.string().min(1),
  assets: z.record(z.string(), AssetSchema),
  rounds: z.array(RoundSchema).min(1),
})
export type Catalog = z.infer<typeof CatalogSchema>

/**
 * Resolves the authoritative starting camera position for a round.
 * For walk rounds, this always reads from startNodeId so coordinates are never duplicated.
 */
export function getRoundStartPoint(round: Round): Point {
  if (round.kind === 'photo') {
    return round.camera
  }
  const startNode = round.nodes.find((node) => node.id === round.startNodeId)
  if (!startNode) {
    throw new Error(
      `Walk round "${round.id}" is missing start node "${round.startNodeId}"`,
    )
  }
  return startNode.camera
}
