import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

type BuildProfile = 'fixture' | 'release'

interface ValidationIssue {
  readonly code: string
  readonly path: string
  readonly message: string
  readonly hint: string
}

interface ValidatedCatalogSummary {
  readonly profile: BuildProfile
  readonly revision: string
  readonly assets: Readonly<Record<string, { readonly id: string; readonly url: string; readonly kind: 'photo' | 'sphere' | 'cover' }>>
  readonly rounds: readonly { readonly kind: 'photo' | 'walk' }[]
}

type ValidationResult =
  | { readonly ok: true; readonly catalog: ValidatedCatalogSummary }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }

interface ValidatorModule {
  readonly validateCatalogData: (
    raw: unknown,
    options: {
      readonly expectedProfile: BuildProfile
      readonly assetExists?: (url: string) => boolean
    },
  ) => ValidationResult
  readonly findSpoilerWarnings: (
    catalog: ValidatedCatalogSummary,
  ) => readonly ValidationIssue[]
}

const STILL_SOFT_LIMIT_BYTES = 600 * 1024 // 600 KB budget from technical-scope.md
const STILL_HARD_LIMIT_BYTES = 2 * 1024 * 1024 // 2 MB hard ceiling
const SPHERE_SOFT_LIMIT_BYTES = 3 * 1024 * 1024 // 3 MB budget from technical-scope.md
const SPHERE_HARD_LIMIT_BYTES = 8 * 1024 * 1024 // 8 MB hard ceiling

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')
const PUBLIC_DIR = path.join(REPO_ROOT, 'public')

function parseProfileArg(argv: readonly string[]): BuildProfile | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    let rawValue: string | undefined
    if (arg === '--profile') {
      rawValue = argv[i + 1]
    } else if (arg.startsWith('--profile=')) {
      rawValue = arg.slice('--profile='.length)
    }
    if (rawValue !== undefined) {
      return rawValue === 'fixture' || rawValue === 'release' ? rawValue : null
    }
  }
  return null
}

function resolvePublicMediaPath(url: string, profile: BuildProfile): string | null {
  if (!url.startsWith(`/media/${profile}/`) || path.posix.normalize(url) !== url) {
    return null
  }
  const relativePath = url.slice(1) // strip leading '/'
  const resolved = path.resolve(PUBLIC_DIR, relativePath)
  const expectedPrefix = path.join(PUBLIC_DIR, 'media', profile) + path.sep
  if (!resolved.startsWith(expectedPrefix)) {
    return null
  }
  return resolved
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
  }
  return `${(bytes / 1024).toFixed(1)} KiB`
}

function printIssues(issues: readonly ValidationIssue[], heading: string): void {
  console.error(`\n${heading} (${issues.length}):`)
  for (const issue of issues) {
    console.error(`  [${issue.code}] ${issue.path}`)
    console.error(`    ${issue.message}`)
    console.error(`    Hint: ${issue.hint}`)
  }
}

async function main(): Promise<void> {
  const profile = parseProfileArg(process.argv.slice(2))
  if (!profile) {
    console.error('Usage: node scripts/validate-content.ts --profile <fixture|release>')
    process.exit(1)
  }

  const catalogFileName = `catalog.${profile}.json`
  const catalogPath = path.join(REPO_ROOT, 'content', catalogFileName)

  if (!fs.existsSync(catalogPath)) {
    printIssues(
      [
        {
          code: 'CATALOG_FILE_MISSING',
          path: `content/${catalogFileName}`,
          message: `Catalog file "${catalogPath}" does not exist.`,
          hint: `Create content/${catalogFileName} with profile "${profile}" and re-run this command.`,
        },
      ],
      `Content validation FAILED for profile "${profile}"`,
    )
    process.exit(1)
  }

  let rawCatalog: unknown
  try {
    const contents = fs.readFileSync(catalogPath, 'utf8')
    rawCatalog = JSON.parse(contents)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    printIssues(
      [
        {
          code: 'CATALOG_JSON_INVALID',
          path: `content/${catalogFileName}`,
          message: `Could not parse content/${catalogFileName} as JSON: ${detail}`,
          hint: 'Fix the JSON syntax error and re-run validation.',
        },
      ],
      `Content validation FAILED for profile "${profile}"`,
    )
    process.exit(1)
  }

  // Load src/content/validate.ts dynamically via file URL so Node 24 executes
  // the single shared validator while tsconfig.node.json (module: nodenext)
  // does not crawl extensionless type-only imports in src/contracts/*.ts.
  const validatorUrl = pathToFileURL(
    path.join(REPO_ROOT, 'src', 'content', 'validate.ts'),
  ).href
  const { findSpoilerWarnings, validateCatalogData } = (await import(
    validatorUrl
  )) as ValidatorModule

  const fileSizes = new Map<string, number>()

  const invalidPaths = new Set<string>()
  const result = validateCatalogData(rawCatalog, {
    expectedProfile: profile,
    assetExists: (url) => {
      const localPath = resolvePublicMediaPath(url, profile)
      if (!localPath) {
        invalidPaths.add(url)
        return false
      }
      try {
        const stats = fs.statSync(localPath)
        if (!stats.isFile()) return false
        fileSizes.set(url, stats.size)
        return true
      } catch {
        return false
      }
    },
  })

  if (!result.ok) {
    printIssues(result.issues, `Content validation FAILED for profile "${profile}"`)
    if (invalidPaths.size) {
      console.error(`Use normalized /media/${profile}/ URLs for: ${[...invalidPaths].join(', ')}`)
    }
    process.exit(1)
  }

  const { catalog } = result
  const hardErrors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []
  let totalBytes = 0

  for (const asset of Object.values(catalog.assets)) {
    const size = fileSizes.get(asset.url)
    if (size === undefined) continue
    totalBytes += size

    const softLimit =
      asset.kind === 'sphere' ? SPHERE_SOFT_LIMIT_BYTES : STILL_SOFT_LIMIT_BYTES
    const hardLimit =
      asset.kind === 'sphere' ? SPHERE_HARD_LIMIT_BYTES : STILL_HARD_LIMIT_BYTES

    if (size > hardLimit) {
      hardErrors.push({
        code: 'ASSET_EXCEEDS_HARD_LIMIT',
        path: `assets.${asset.id}.url`,
        message: `Asset "${asset.id}" (${asset.kind}) is ${formatBytes(size)}, exceeding the hard limit of ${formatBytes(hardLimit)}.`,
        hint: 'Resize or re-encode the media file to reduce transfer size.',
      })
    } else if (size > softLimit) {
      warnings.push({
        code: 'ASSET_EXCEEDS_BUDGET',
        path: `assets.${asset.id}.url`,
        message: `Asset "${asset.id}" (${asset.kind}) is ${formatBytes(size)}, above the soft target budget of ${formatBytes(softLimit)}.`,
        hint: 'Consider compressing this asset to meet the target transfer budget.',
      })
    }
  }

  if (profile === 'fixture') {
    warnings.push(...findSpoilerWarnings(catalog))
  }

  if (hardErrors.length > 0) {
    printIssues(hardErrors, `Content validation FAILED for profile "${profile}"`)
    process.exit(1)
  }

  if (warnings.length > 0) {
    printIssues(warnings, `Warnings for profile "${profile}"`)
  }

  const photoRounds = catalog.rounds.filter((r) => r.kind === 'photo').length
  const walkRounds = catalog.rounds.filter((r) => r.kind === 'walk').length
  const assetCount = Object.keys(catalog.assets).length

  console.log(
    `Content validation PASSED [profile=${catalog.profile}, revision=${catalog.revision}, rounds=${catalog.rounds.length} (${photoRounds} photo, ${walkRounds} walk), assets=${assetCount}, media=${formatBytes(totalBytes)}]`,
  )
}

await main()
