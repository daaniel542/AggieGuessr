import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  DAILY_ROUND_COUNT,
  DAILY_SCORING_VERSION,
  formatDateKey,
  isDailyPointInBounds,
  isValidDateKey,
  type DailyBounds,
  type DailyDateKey,
  type DailyPoint,
  type DailySafeAsset,
  type DailySafeMedia,
  type DailySafeRound,
} from '../shared/daily.ts'

interface CatalogPhotoRound {
  readonly kind: 'photo'
  readonly id: string
  readonly label: string
  readonly revealNote?: string
  readonly assetId: string
  readonly camera: DailyPoint
}

interface CatalogWalkNodeLink {
  readonly targetNodeId: string
  readonly yaw: number
  readonly pitch: number
  readonly arrivalYaw: number
  readonly label: string
}

interface CatalogWalkNode {
  readonly id: string
  readonly sphereAssetId: string
  readonly camera: DailyPoint
  readonly links: readonly CatalogWalkNodeLink[]
}

interface CatalogWalkRound {
  readonly kind: 'walk'
  readonly id: string
  readonly label: string
  readonly revealNote?: string
  readonly startNodeId: string
  readonly initialYaw: number
  readonly initialPitch: number
  readonly fallbackAssetId: string
  readonly nodes: readonly CatalogWalkNode[]
}

type CatalogRound = CatalogPhotoRound | CatalogWalkRound

interface CatalogData {
  readonly schemaVersion: 1
  readonly profile: 'fixture' | 'release'
  readonly revision: string
  readonly mapRevision: string
  readonly bounds: DailyBounds
  readonly homepageCoverAssetId: string
  readonly assets: Readonly<Record<string, DailySafeAsset>>
  readonly rounds: readonly CatalogRound[]
}

interface ValidationIssue {
  readonly code: string
  readonly path: string
  readonly message: string
  readonly hint: string
}

type ValidationResult =
  | { readonly ok: true; readonly catalog: CatalogData }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }

interface ValidatorModule {
  readonly validateCatalogData: (
    raw: unknown,
    options: {
      readonly expectedProfile: 'fixture' | 'release'
      readonly assetExists?: (url: string) => boolean
    },
  ) => ValidationResult
}

interface StoredRoundRecord {
  readonly roundId: string
  readonly kind: 'photo' | 'walk'
  readonly label: string
  readonly revealNote?: string
  readonly startPoint: DailyPoint
  readonly safeRound: DailySafeRound
}

interface StoredDailyChallenge {
  readonly day: DailyDateKey
  readonly revision: string
  readonly scoringVersion: number
  readonly bounds: DailyBounds
  readonly roundIds: readonly string[]
  readonly rounds: readonly StoredRoundRecord[]
  readonly assets: Readonly<Record<string, DailySafeAsset>>
  readonly createdAtMs: number
  readonly publishedBy: string
}

interface SanitizeModule {
  readonly toSafeMedia: (challenge: StoredDailyChallenge, index: number) => DailySafeMedia
  readonly assertNoAnswerLeak: (media: DailySafeMedia) => void
}

interface StoreModule {
  readonly checkPublishingRunway: (
    db: FirestoreLike,
    fromDay: DailyDateKey,
    minDays?: number,
  ) => Promise<{
    readonly remainingDays: number
    readonly lowRunway: boolean
    readonly missingDays: readonly DailyDateKey[]
  }>
}

interface FirestoreDocSnapshotLike {
  readonly exists: boolean
}

interface FirestoreDocRefLike {
  create(data: StoredDailyChallenge): Promise<unknown>
  get(): Promise<FirestoreDocSnapshotLike>
}

interface FirestoreCollectionLike {
  doc(id: string): FirestoreDocRefLike
}

interface FirestoreLike {
  collection(path: string): FirestoreCollectionLike
}

interface CliOptions {
  readonly catalogPath: string
  readonly startDay: DailyDateKey
  readonly days: number
  readonly dryRun: boolean
  readonly seed: string
  readonly projectId: string
  readonly publishedBy: string
  readonly minRunway: number
  readonly manifestPath?: string
}

interface ExportedMediaManifest {
  readonly schemaVersion: 1
  readonly version: string
  readonly assets: Readonly<Record<string, string>>
}

const DEFAULT_SEED = 'aggieguessr-daily-v1'
const DEFAULT_PROJECT_ID = 'demo-aggieguessr'
const DEFAULT_PUBLISHED_BY = 'publish-daily-cli'
const DEFAULT_MIN_RUNWAY = 7
const CHALLENGE_COLLECTION = 'days'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')
const PUBLIC_DIR = path.join(REPO_ROOT, 'public')

function usage(): string {
  return [
    'Usage: node scripts/publish-daily.ts --catalog <path> --start <YYYY-MM-DD> --days <n> [options]',
    '',
    'Options:',
    '  --catalog <path>        Path to catalog JSON file (required)',
    '  --start <YYYY-MM-DD>    First Pacific calendar day to publish (required)',
    '  --days <n>              Number of consecutive days to publish (1..365, required)',
    '  --dry-run               Validate, build payloads, and check runway without writing',
    '  --confirm-prod          Required when writing to a non-demo project without FIRESTORE_EMULATOR_HOST',
    '  --seed <str>            Deterministic shuffle seed (default: aggieguessr-daily-v1)',
    '  --project <id>          Firebase project ID (default: demo-aggieguessr)',
    '  --published-by <str>    Publisher identity recorded on docs (default: publish-daily-cli)',
    '  --min-runway <n>        Minimum days runway threshold before warning (0..90, default: 7)',
    '  --manifest <path>       Optional asset-id -> opaque URL manifest from export-public-media.ts',
  ].join('\n')
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  const values = new Map<string, string>()
  let dryRun = false
  let confirmProd = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      dryRun = true
      continue
    }
    if (arg === '--confirm-prod') {
      confirmProd = true
      continue
    }
    if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    }
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument "${arg}".\n\n${usage()}`)
    }
    const eqIndex = arg.indexOf('=')
    if (eqIndex !== -1) {
      values.set(arg.slice(2, eqIndex), arg.slice(eqIndex + 1))
      continue
    }
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for --${key}.\n\n${usage()}`)
    }
    values.set(key, next)
    i += 1
  }

  const catalogPath = values.get('catalog')
  const startDay = values.get('start')
  const rawDays = values.get('days')

  if (!catalogPath || !startDay || !rawDays) {
    throw new Error(`Missing required arguments.\n\n${usage()}`)
  }
  if (!isValidDateKey(startDay)) {
    throw new Error(`Invalid --start date key "${startDay}". Expected YYYY-MM-DD.`)
  }
  const days = Number(rawDays)
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new Error(`Invalid --days value "${rawDays}". Expected an integer between 1 and 365.`)
  }

  const rawMinRunway = values.get('min-runway')
  const minRunway = rawMinRunway === undefined ? DEFAULT_MIN_RUNWAY : Number(rawMinRunway)
  if (!Number.isInteger(minRunway) || minRunway < 0 || minRunway > 90) {
    throw new Error(
      `Invalid --min-runway value "${String(rawMinRunway)}". Expected an integer between 0 and 90.`,
    )
  }

  const projectId = values.get('project') ?? DEFAULT_PROJECT_ID
  const isDemoProject = projectId.startsWith('demo-')
  const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST?.trim())
  if (!dryRun && !isDemoProject && !usingEmulator && !confirmProd) {
    throw new Error(
      `Refusing to write to non-demo project "${projectId}" without FIRESTORE_EMULATOR_HOST set. Re-run with --confirm-prod to publish to live Firestore.`,
    )
  }

  const rawManifest = values.get('manifest')

  return {
    catalogPath: path.resolve(REPO_ROOT, catalogPath),
    startDay,
    days,
    dryRun,
    seed: values.get('seed') ?? DEFAULT_SEED,
    projectId,
    publishedBy: values.get('published-by') ?? DEFAULT_PUBLISHED_BY,
    minRunway,
    ...(rawManifest ? { manifestPath: path.resolve(REPO_ROOT, rawManifest) } : {}),
  }
}

function addCalendarDays(day: DailyDateKey, offsetDays: number): DailyDateKey {
  const [year, month, date] = day.split('-').map(Number)
  const utc = new Date(Date.UTC(year, month - 1, date + offsetDays))
  return formatDateKey(
    utc.getUTCFullYear(),
    utc.getUTCMonth() + 1,
    utc.getUTCDate(),
  )
}

function createDeterministicRng(seedText: string): () => number {
  const seedHash = crypto.createHash('sha256').update(seedText, 'utf8').digest()
  let counter = 0
  let pool = Buffer.alloc(0)
  let offset = 0

  return () => {
    if (offset + 4 > pool.length) {
      const counterBuf = Buffer.alloc(4)
      counterBuf.writeUInt32BE(counter, 0)
      counter += 1
      pool = crypto.createHash('sha256').update(seedHash).update(counterBuf).digest()
      offset = 0
    }
    const value = pool.readUInt32BE(offset)
    offset += 4
    return value
  }
}

function deterministicShuffle<T>(items: readonly T[], seedText: string): T[] {
  const result = [...items]
  const nextUint32 = createDeterministicRng(seedText)
  for (let i = result.length - 1; i > 0; i -= 1) {
    const range = i + 1
    // Rejection sampling avoids modulo bias across the uint32 range.
    const limit = 0x1_0000_0000 - (0x1_0000_0000 % range)
    let rand = nextUint32()
    while (rand >= limit) {
      rand = nextUint32()
    }
    const j = rand % range
    const tmp = result[i]
    result[i] = result[j]
    result[j] = tmp
  }
  return result
}

function isValidMediaUrl(url: string): boolean {
  if (typeof url !== 'string' || url.trim().length === 0) return false
  if (url.startsWith('/')) {
    if (url.includes('..') || url.includes('\\')) return false
    const clean = url.split('?')[0]?.split('#')[0] ?? url
    return path.posix.normalize(clean) === clean
  }
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function collectRoundAssetIds(round: CatalogRound): string[] {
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

function toStoredRoundRecord(round: CatalogRound): StoredRoundRecord {
  if (round.kind === 'photo') {
    return {
      roundId: round.id,
      kind: 'photo',
      label: round.label,
      ...(round.revealNote !== undefined ? { revealNote: round.revealNote } : {}),
      startPoint: { lat: round.camera.lat, lng: round.camera.lng },
      safeRound: {
        kind: 'photo',
        id: round.id,
        assetId: round.assetId,
      },
    }
  }

  const startNode = round.nodes.find((node) => node.id === round.startNodeId)
  if (!startNode) {
    throw new Error(`Walk round "${round.id}" is missing startNodeId "${round.startNodeId}"`)
  }
  return {
    roundId: round.id,
    kind: 'walk',
    label: round.label,
    ...(round.revealNote !== undefined ? { revealNote: round.revealNote } : {}),
    startPoint: { lat: startNode.camera.lat, lng: startNode.camera.lng },
    safeRound: {
      kind: 'walk',
      id: round.id,
      startNodeId: round.startNodeId,
      initialYaw: round.initialYaw,
      initialPitch: round.initialPitch,
      fallbackAssetId: round.fallbackAssetId,
      nodes: round.nodes.map((node) => ({
        id: node.id,
        sphereAssetId: node.sphereAssetId,
        links: node.links.map((link) => ({
          targetNodeId: link.targetNodeId,
          yaw: link.yaw,
          pitch: link.pitch,
          arrivalYaw: link.arrivalYaw,
          label: link.label,
        })),
      })),
    },
  }
}

function buildDailyChallenge(
  catalog: CatalogData,
  day: DailyDateKey,
  options: CliOptions,
  createdAtMs: number,
  sanitize: SanitizeModule,
  manifestAssets?: Readonly<Record<string, string>>,
): StoredDailyChallenge {
  const sortedRounds = [...catalog.rounds].sort((a, b) => a.id.localeCompare(b.id))
  const selected = deterministicShuffle(sortedRounds, `${options.seed}:${day}`).slice(
    0,
    DAILY_ROUND_COUNT,
  )

  if (selected.length !== DAILY_ROUND_COUNT) {
    throw new Error(
      `Expected ${DAILY_ROUND_COUNT} rounds for ${day}, got ${selected.length}`,
    )
  }

  const seenIds = new Set<string>()
  const roundRecords: StoredRoundRecord[] = []
  const assets: Record<string, DailySafeAsset> = {}

  for (const round of selected) {
    if (seenIds.has(round.id)) {
      throw new Error(`Duplicate round ID "${round.id}" selected for ${day}`)
    }
    seenIds.add(round.id)

    const record = toStoredRoundRecord(round)
    if (!isDailyPointInBounds(record.startPoint, catalog.bounds)) {
      throw new Error(
        `Round "${round.id}" start point is outside catalog bounds for ${day}`,
      )
    }
    roundRecords.push(record)

    for (const assetId of collectRoundAssetIds(round)) {
      const asset = catalog.assets[assetId]
      if (!asset) {
        throw new Error(`Round "${round.id}" references missing asset "${assetId}"`)
      }
      const mappedUrl = manifestAssets ? manifestAssets[assetId] : asset.url
      if (!mappedUrl) {
        throw new Error(
          `Asset "${assetId}" is missing from media manifest "${options.manifestPath ?? ''}"`,
        )
      }
      if (!isValidMediaUrl(mappedUrl)) {
        throw new Error(`Asset "${assetId}" has invalid media URL "${mappedUrl}"`)
      }
      // The release bundle excludes both raw media directories. Fixture
      // games on the demo emulator still need the original fixture photos.
      const localFixture = catalog.profile === 'fixture' &&
        (options.projectId.startsWith('demo-') || Boolean(process.env.FIRESTORE_EMULATOR_HOST?.trim()))
      if (mappedUrl.startsWith('/media/release/') ||
          (!localFixture && mappedUrl.startsWith('/media/fixture/'))) {
        throw new Error(
          `Asset "${assetId}" uses a path excluded from release builds. Export media and pass --manifest with the published URLs.`,
        )
      }
      assets[assetId] = {
        id: asset.id,
        url: mappedUrl,
        kind: asset.kind,
        width: asset.width,
        height: asset.height,
        alt: asset.alt,
        credit: {
          sourceUrl: asset.credit.sourceUrl,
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
  }

  const roundIds = roundRecords.map((r) => r.roundId)
  const digest = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        catalogRevision: catalog.revision,
        day,
        scoringVersion: DAILY_SCORING_VERSION,
        roundIds,
        bounds: catalog.bounds,
      }),
    )
    .digest('hex')
    .slice(0, 8)

  const challenge: StoredDailyChallenge = {
    day,
    revision: `${catalog.revision}-${day}-${digest}`,
    scoringVersion: DAILY_SCORING_VERSION,
    bounds: {
      south: catalog.bounds.south,
      west: catalog.bounds.west,
      north: catalog.bounds.north,
      east: catalog.bounds.east,
    },
    roundIds,
    rounds: roundRecords,
    assets,
    createdAtMs,
    publishedBy: options.publishedBy,
  }

  // Verify every round's safe media projection passes the leak checker.
  for (let i = 0; i < challenge.rounds.length; i += 1) {
    const safeMedia = sanitize.toSafeMedia(challenge, i)
    sanitize.assertNoAnswerLeak(safeMedia)
  }

  return challenge
}

function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { code?: unknown; message?: unknown }
  if (candidate.code === 6 || candidate.code === 'already-exists' || candidate.code === 'ALREADY_EXISTS') {
    return true
  }
  return typeof candidate.message === 'string' && candidate.message.includes('ALREADY_EXISTS')
}

function loadFirestoreAdmin(projectId: string): FirestoreLike {
  const functionsPkgPath = path.join(REPO_ROOT, 'functions', 'package.json')
  const functionsRequire = createRequire(functionsPkgPath)
  const adminApp = functionsRequire('firebase-admin/app') as {
    getApps(): unknown[]
    initializeApp(options: { projectId: string }): unknown
  }
  const adminFirestore = functionsRequire('firebase-admin/firestore') as {
    getFirestore(): FirestoreLike
  }

  if (adminApp.getApps().length === 0) {
    adminApp.initializeApp({ projectId })
  }
  return adminFirestore.getFirestore()
}

function resolveLocalMediaPath(url: string, profile: 'fixture' | 'release'): string | null {
  if (!url.startsWith(`/media/${profile}/`) || path.posix.normalize(url) !== url) {
    return null
  }
  const resolved = path.resolve(PUBLIC_DIR, url.slice(1))
  const expectedPrefix = path.join(PUBLIC_DIR, 'media', profile) + path.sep
  return resolved.startsWith(expectedPrefix) ? resolved : null
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2))

  if (!fs.existsSync(options.catalogPath)) {
    throw new Error(`Catalog file not found: "${options.catalogPath}"`)
  }

  const rawCatalog = JSON.parse(fs.readFileSync(options.catalogPath, 'utf8')) as {
    profile?: unknown
  }
  const profile = rawCatalog?.profile
  if (profile !== 'fixture' && profile !== 'release') {
    throw new Error(`Catalog profile must be "fixture" or "release", received ${String(profile)}`)
  }

  const validatorUrl = pathToFileURL(
    path.join(REPO_ROOT, 'src', 'content', 'validate.ts'),
  ).href
  const sanitizeUrl = pathToFileURL(
    path.join(REPO_ROOT, 'functions', 'src', 'challenge', 'sanitize.ts'),
  ).href
  const storeUrl = pathToFileURL(
    path.join(REPO_ROOT, 'functions', 'src', 'challenge', 'store.ts'),
  ).href

  const { validateCatalogData } = (await import(validatorUrl)) as ValidatorModule
  const sanitize = (await import(sanitizeUrl)) as SanitizeModule

  const validation = validateCatalogData(rawCatalog, {
    expectedProfile: profile,
    assetExists: (url) => {
      if (!isValidMediaUrl(url)) return false
      if (url.startsWith('http://') || url.startsWith('https://')) return true
      const localPath = resolveLocalMediaPath(url, profile)
      if (!localPath) {
        const genericLocal = path.resolve(PUBLIC_DIR, url.slice(1))
        return genericLocal.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(genericLocal)
      }
      return fs.existsSync(localPath)
    },
  })

  if (!validation.ok) {
    console.error(`Catalog validation FAILED (${validation.issues.length}):`)
    for (const issue of validation.issues) {
      console.error(`  [${issue.code}] ${issue.path}: ${issue.message}`)
    }
    process.exit(1)
  }

  const catalog = validation.catalog
  if (catalog.rounds.length < DAILY_ROUND_COUNT) {
    throw new Error(
      `Catalog has ${catalog.rounds.length} round(s); at least ${DAILY_ROUND_COUNT} distinct rounds are required to publish a daily challenge.`,
    )
  }

  let manifestAssets: Readonly<Record<string, string>> | undefined
  if (options.manifestPath) {
    if (!fs.existsSync(options.manifestPath)) {
      throw new Error(`Media manifest not found: "${options.manifestPath}"`)
    }
    const rawManifest = JSON.parse(
      fs.readFileSync(options.manifestPath, 'utf8'),
    ) as Partial<ExportedMediaManifest>
    if (!rawManifest || typeof rawManifest.assets !== 'object' || rawManifest.assets === null) {
      throw new Error(`Media manifest "${options.manifestPath}" is missing an "assets" map`)
    }
    manifestAssets = rawManifest.assets
  }

  for (const asset of Object.values(catalog.assets)) {
    const resolvedUrl = manifestAssets ? manifestAssets[asset.id] : asset.url
    if (resolvedUrl && !isValidMediaUrl(resolvedUrl)) {
      throw new Error(`Asset "${asset.id}" has invalid media URL "${resolvedUrl}"`)
    }
  }

  const nowMs = Date.now()
  const planned: StoredDailyChallenge[] = []
  for (let offset = 0; offset < options.days; offset += 1) {
    const day = addCalendarDays(options.startDay, offset)
    planned.push(buildDailyChallenge(catalog, day, options, nowMs, sanitize, manifestAssets))
  }

  if (options.dryRun) {
    console.log(
      `[DRY RUN] Project=${options.projectId} Catalog=${path.relative(REPO_ROOT, options.catalogPath)} Profile=${catalog.profile} Seed="${options.seed}" Days=${planned.length}`,
    )
    for (const challenge of planned) {
      console.log(
        `  ${challenge.day}  rev=${challenge.revision}  rounds=[${challenge.roundIds.join(', ')}]  assets=${Object.keys(challenge.assets).length}  safeMedia=OK`,
      )
    }

    const lowRunway = planned.length < options.minRunway
    if (lowRunway) {
      console.warn(
        `WARNING: Publishing runway is ${planned.length} day(s), below minimum threshold of ${options.minRunway} day(s).`,
      )
    } else {
      console.log(
        `Runway check OK: ${planned.length} day(s) planned (minimum ${options.minRunway}).`,
      )
    }
    return
  }

  const db = loadFirestoreAdmin(options.projectId)
  const store = (await import(storeUrl)) as StoreModule

  let createdCount = 0
  let skippedCount = 0

  console.log(
    `Publishing ${planned.length} daily challenge(s) to project=${options.projectId} (create-only)...`,
  )
  for (const challenge of planned) {
    try {
      await db.collection(CHALLENGE_COLLECTION).doc(challenge.day).create(challenge)
      createdCount += 1
      console.log(`  CREATED  ${challenge.day}  rev=${challenge.revision}`)
    } catch (error) {
      if (isAlreadyExistsError(error)) {
        skippedCount += 1
        console.log(`  SKIPPED  ${challenge.day}  (already exists; immutable)`)
        continue
      }
      throw error
    }
  }

  const runway = await store.checkPublishingRunway(db, options.startDay, options.minRunway)
  console.log(
    `Summary: created=${createdCount} skipped=${skippedCount} total=${planned.length} runway=${runway.remainingDays}/${options.minRunway}`,
  )
  if (runway.lowRunway) {
    console.warn(
      `WARNING: Low publishing runway! ${runway.remainingDays} of ${options.minRunway} day(s) published starting ${options.startDay}. Missing: ${runway.missingDays.join(', ')}`,
    )
  }
}

await main()
