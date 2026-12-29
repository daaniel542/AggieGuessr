import { describe, expect, it } from 'vitest'
import fixtureCatalog from '../../content/catalog.fixture.json'
import type { Asset, Catalog, Credit, Round } from '../contracts/catalog.ts'
import { UC_DAVIS_DEFAULT_BOUNDS } from '../contracts/geo.ts'
import { validateCatalogData } from './validate.ts'

function makeCredit(overrides: Partial<Credit> = {}): Credit {
  return {
    sourceUrl: 'https://example.org/source',
    creator: 'Campus Photographer',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    edits: 'Resized and stripped EXIF metadata.',
    verifiedAt: '2026-12-26',
    ...overrides,
  }
}

function makeAsset(id: string, kind: Asset['kind'], overrides: Partial<Asset> = {}): Asset {
  const isSphere = kind === 'sphere'
  return {
    id,
    url: `/media/release/${id}.jpg`,
    kind,
    width: isSphere ? 4096 : 1600,
    height: isSphere ? 2048 : 1200,
    alt: isSphere
      ? 'Panoramic view along a shaded campus walkway with benches'
      : 'Outdoor campus scene featuring trees, pavement, and brick walls',
    credit: makeCredit(),
    ...overrides,
  }
}

function makeWalkRound(id: string, baseLat: number, baseLng: number): {
  round: Round
  assets: Record<string, Asset>
} {
  const fallbackId = `${id}-fallback`
  const sphereA = `${id}-sphere-a`
  const sphereB = `${id}-sphere-b`
  const sphereC = `${id}-sphere-c`
  return {
    assets: {
      [fallbackId]: makeAsset(fallbackId, 'photo'),
      [sphereA]: makeAsset(sphereA, 'sphere'),
      [sphereB]: makeAsset(sphereB, 'sphere'),
      [sphereC]: makeAsset(sphereC, 'sphere'),
    },
    round: {
      kind: 'walk',
      id,
      label: `Walk Route ${id}`,
      startNodeId: 'node-b',
      initialYaw: 0,
      initialPitch: 0,
      fallbackAssetId: fallbackId,
      nodes: [
        {
          id: 'node-a',
          sphereAssetId: sphereA,
          camera: { lat: baseLat, lng: baseLng - 0.0002 },
          links: [
            {
              targetNodeId: 'node-b',
              yaw: 90,
              pitch: -5,
              arrivalYaw: 90,
              label: 'Step east toward middle stop',
            },
          ],
        },
        {
          id: 'node-b',
          sphereAssetId: sphereB,
          camera: { lat: baseLat, lng: baseLng },
          links: [
            {
              targetNodeId: 'node-a',
              yaw: -90,
              pitch: -5,
              arrivalYaw: -90,
              label: 'Step west along path',
            },
            {
              targetNodeId: 'node-c',
              yaw: 90,
              pitch: -5,
              arrivalYaw: 90,
              label: 'Step east along path',
            },
          ],
        },
        {
          id: 'node-c',
          sphereAssetId: sphereC,
          camera: { lat: baseLat, lng: baseLng + 0.0002 },
          links: [
            {
              targetNodeId: 'node-b',
              yaw: -90,
              pitch: -5,
              arrivalYaw: -90,
              label: 'Step west back to middle stop',
            },
          ],
        },
      ],
    },
  }
}

function makeValidReleaseCatalog(): Catalog {
  const assets: Record<string, Asset> = {
    'cover-01': makeAsset('cover-01', 'cover'),
  }
  const rounds: Round[] = []

  for (let i = 0; i < 8; i += 1) {
    const assetId = `photo-${i + 1}`
    assets[assetId] = makeAsset(assetId, 'photo')
    rounds.push({
      kind: 'photo',
      id: `round-photo-${i + 1}`,
      label: `Campus Spot ${i + 1}`,
      assetId,
      camera: {
        lat: 38.532 + i * 0.001,
        lng: -121.755 + i * 0.001,
      },
    })
  }

  const walk1 = makeWalkRound('walk-1', 38.5405, -121.749)
  const walk2 = makeWalkRound('walk-2', 38.5425, -121.753)
  Object.assign(assets, walk1.assets, walk2.assets)
  rounds.push(walk1.round, walk2.round)

  return {
    schemaVersion: 1,
    profile: 'release',
    revision: 'release-test-1',
    mapRevision: 'osm-test-1',
    bounds: { ...UC_DAVIS_DEFAULT_BOUNDS },
    homepageCoverAssetId: 'cover-01',
    assets,
    rounds,
  }
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function expectFailureCodes(result: ReturnType<typeof validateCatalogData>): string[] {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('Expected validation failure')
  for (const issue of result.issues) {
    expect(issue.code.length).toBeGreaterThan(0)
    expect(issue.path.length).toBeGreaterThan(0)
    expect(issue.message.length).toBeGreaterThan(0)
    expect(issue.hint.length).toBeGreaterThan(0)
  }
  return result.issues.map((i) => i.code)
}

describe('validateCatalogData', () => {
  it('accepts the real M1 fixture catalog', () => {
    const result = validateCatalogData(fixtureCatalog, {
      expectedProfile: 'fixture',
      assetExists: () => true,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.catalog.profile).toBe('fixture')
      expect(result.catalog.rounds.length).toBeGreaterThanOrEqual(7)
    }
  })

  it('accepts a valid 10-round release catalog (8 photos + 2 walks)', () => {
    const catalog = makeValidReleaseCatalog()
    const result = validateCatalogData(catalog, {
      expectedProfile: 'release',
      assetExists: () => true,
    })
    expect(result.ok).toBe(true)
  })

  it('rejects profile mismatch', () => {
    const catalog = makeValidReleaseCatalog()
    const codes = expectFailureCodes(
      validateCatalogData(catalog, { expectedProfile: 'fixture' }),
    )
    expect(codes).toContain('PROFILE_MISMATCH')
  })

  it('rejects insufficient release inventory for both photos and walks', () => {
    const catalog = makeValidReleaseCatalog()
    const trimmed: Catalog = {
      ...catalog,
      rounds: catalog.rounds.slice(0, 5),
    }
    const codes = expectFailureCodes(
      validateCatalogData(trimmed, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('INSUFFICIENT_PHOTO_ROUNDS')
    expect(codes).toContain('INSUFFICIENT_WALK_ROUNDS')
  })

  it('rejects duplicate round IDs', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    next.rounds[1] = { ...next.rounds[1], id: next.rounds[0].id }
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('DUPLICATE_ROUND_ID')
  })

  it('rejects duplicate start coordinates within 1 meter across distinct rounds', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const first = next.rounds[0]
    const second = next.rounds[1]
    if (first.kind === 'photo' && second.kind === 'photo') {
      second.camera = { lat: first.camera.lat + 0.000002, lng: first.camera.lng }
    }
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('DUPLICATE_START_COORDINATES')
  })

  it('rejects lat/lng inversion with a swap hint', () => {
    const catalog = clone(fixtureCatalog)
    const round = catalog.rounds[0]
    const lat = round.camera.lat
    const lng = round.camera.lng
    round.camera = { lat: lng, lng: lat }

    const result = validateCatalogData(catalog, { expectedProfile: 'fixture' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      const schemaIssue = result.issues.find((i) => i.code === 'SCHEMA_ERROR')
      expect(schemaIssue).toBeDefined()
      expect(schemaIssue?.hint).toContain('latitude')
    }
  })

  it('rejects out-of-bounds coordinates (including strictly on the boundary) with lat/lng hint', () => {
    const catalog = clone(fixtureCatalog)
    catalog.rounds[0].camera = {
      lat: catalog.bounds.south,
      lng: -121.75,
    }
    const result = validateCatalogData(catalog, { expectedProfile: 'fixture' })
    const codes = expectFailureCodes(result)
    expect(codes).toContain('POINT_OUT_OF_BOUNDS')
    if (!result.ok) {
      const issue = result.issues.find((i) => i.code === 'POINT_OUT_OF_BOUNDS')
      expect(issue?.hint.toLowerCase()).toContain('lat')
      expect(issue?.hint.toLowerCase()).toContain('lng')
    }
  })

  it('rejects missing assets and missing media files via assetExists', () => {
    const catalog = makeValidReleaseCatalog()
    const missingRef = clone(catalog)
    if (missingRef.rounds[0].kind === 'photo') {
      missingRef.rounds[0].assetId = 'does-not-exist'
    }
    expect(
      expectFailureCodes(
        validateCatalogData(missingRef, { expectedProfile: 'release' }),
      ),
    ).toContain('MISSING_ASSET')

    const missingFile = validateCatalogData(catalog, {
      expectedProfile: 'release',
      assetExists: (url) => !url.endsWith('/photo-1.jpg'),
    })
    expect(expectFailureCodes(missingFile)).toContain('MISSING_MEDIA_FILE')
  })

  it('rejects homepage cover reusing a playable round asset', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    next.homepageCoverAssetId = 'photo-1'
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('COVER_REUSES_ROUND_ASSET')
    expect(codes).toContain('WRONG_ASSET_KIND')
  })

  it('rejects missing or blank credit fields', () => {
    const catalog = clone(fixtureCatalog)
    catalog.assets['asset-fixture-01'].credit.creator = ''
    expect(
      expectFailureCodes(
        validateCatalogData(catalog, { expectedProfile: 'fixture' }),
      ),
    ).toContain('SCHEMA_ERROR')

    const whitespaceCredit = clone(fixtureCatalog)
    whitespaceCredit.assets['asset-fixture-01'].credit.edits = '   '
    expect(
      expectFailureCodes(
        validateCatalogData(whitespaceCredit, { expectedProfile: 'fixture' }),
      ),
    ).toContain('BLANK_CREDIT_FIELD')
  })

  it('rejects spoiler filenames and alt text in release profile', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const round = next.rounds[0]
    if (round.kind === 'photo') {
      round.label = 'Shields Library Courtyard'
      next.assets[round.assetId].url = '/media/release/shields-library-entry.jpg'
      next.assets[round.assetId].alt = 'Quiet courtyard outside Shields Library'
    }
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('SPOILER_IN_ASSET_URL')
    expect(codes).toContain('SPOILER_IN_ASSET_ALT')
  })

  it('rejects dangling walk links', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const walk = next.rounds.find((r) => r.kind === 'walk')
    if (!walk || walk.kind !== 'walk') throw new Error('Missing walk')
    walk.nodes[0].links[0].targetNodeId = 'node-ghost'
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('DANGLING_LINK')
  })

  it('rejects self links in walk nodes', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const walk = next.rounds.find((r) => r.kind === 'walk')
    if (!walk || walk.kind !== 'walk') throw new Error('Missing walk')
    walk.nodes[1].links.push({
      targetNodeId: 'node-b',
      yaw: 0,
      pitch: 0,
      arrivalYaw: 0,
      label: 'Self loop',
    })
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('SELF_LINK')
  })

  it('rejects unreachable walk nodes', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const walk = next.rounds.find((r) => r.kind === 'walk')
    if (!walk || walk.kind !== 'walk') throw new Error('Missing walk')
    walk.nodes[1].links = walk.nodes[1].links.filter(
      (link) => link.targetNodeId !== 'node-c',
    )
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('UNREACHABLE_NODE')
  })

  it('rejects one-way links and missing return paths back to startNodeId', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const walk = next.rounds.find((r) => r.kind === 'walk')
    if (!walk || walk.kind !== 'walk') throw new Error('Missing walk')
    walk.nodes[2].links = []
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('MISSING_RETURN_PATH')
    expect(codes).toContain('ONE_WAY_LINK')
  })

  it('rejects walk rounds with fewer than 2 nodes', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    const walk = next.rounds.find((r) => r.kind === 'walk')
    if (!walk || walk.kind !== 'walk') throw new Error('Missing walk')
    walk.nodes = [walk.nodes[1]]
    walk.nodes[0].links = []
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('WALK_TOO_FEW_NODES')
  })

  it('rejects sphere assets whose aspect ratio deviates more than 2% from 2:1', () => {
    const catalog = makeValidReleaseCatalog()
    const next = clone(catalog)
    next.assets['walk-1-sphere-b'].width = 3000
    next.assets['walk-1-sphere-b'].height = 2000
    const codes = expectFailureCodes(
      validateCatalogData(next, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('INVALID_SPHERE_ASPECT_RATIO')
  })

  it('rejects missing or reused walk fallback assets', () => {
    const catalog = makeValidReleaseCatalog()
    const missingFallback = clone(catalog)
    const walk1 = missingFallback.rounds.find((r) => r.kind === 'walk')
    if (!walk1 || walk1.kind !== 'walk') throw new Error('Missing walk')
    walk1.fallbackAssetId = 'missing-fallback'
    expect(
      expectFailureCodes(
        validateCatalogData(missingFallback, { expectedProfile: 'release' }),
      ),
    ).toContain('MISSING_ASSET')

    const reusedFallback = clone(catalog)
    const walk2 = reusedFallback.rounds.find((r) => r.kind === 'walk')
    if (!walk2 || walk2.kind !== 'walk') throw new Error('Missing walk')
    walk2.fallbackAssetId = walk2.nodes[1].sphereAssetId
    const codes = expectFailureCodes(
      validateCatalogData(reusedFallback, { expectedProfile: 'release' }),
    )
    expect(codes).toContain('FALLBACK_REUSES_SPHERE')
    expect(codes).toContain('WRONG_ASSET_KIND')
  })
})
