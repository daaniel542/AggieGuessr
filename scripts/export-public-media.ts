import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

interface CatalogAssetInput {
  readonly id: string
  readonly url: string
  readonly kind: 'photo' | 'sphere' | 'cover'
}

interface CatalogInput {
  readonly revision: string
  readonly assets: Readonly<Record<string, CatalogAssetInput>>
}

interface ExportCliOptions {
  readonly catalogPath: string
  readonly outDir: string
  readonly sourceRoot: string
  readonly publicBase: string
  readonly manifestPath: string
  readonly allowPublicManifest: boolean
  readonly dryRun: boolean
}

interface ExportedManifest {
  readonly schemaVersion: 1
  readonly version: string
  readonly assets: Readonly<Record<string, string>>
}

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_SOURCE_ROOT = path.join(REPO_ROOT, 'public')
const DEFAULT_MANIFEST_PATH = path.join(REPO_ROOT, 'content', 'media-manifest.json')
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_SENSITIVE_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt'])
const WEBP_SENSITIVE_CHUNKS = new Set(['EXIF', 'XMP '])
const WEBP_VP8X_XMP_FLAG = 0x04
const WEBP_VP8X_EXIF_FLAG = 0x08

function isSensitiveJpegMarker(marker: number): boolean {
  // Strip APP1..APP15 (0xE1..0xEF: EXIF, GPS, XMP, IPTC, ICC, Adobe, etc.) and COM (0xFE).
  return (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe
}

function isStandaloneJpegMarker(marker: number): boolean {
  return marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)
}

/**
 * Strips EXIF/APP1-APP15 and COM metadata segments from a JPEG buffer while
 * keeping APP0 (JFIF), quantization/Huffman tables, frame headers, and scan data.
 */
export function stripJpegMetadata(input: Buffer): {
  readonly buffer: Buffer
  readonly strippedMarkers: readonly string[]
} {
  if (input.length < 2 || input[0] !== 0xff || input[1] !== 0xd8) {
    throw new Error('Input buffer is not a valid JPEG (missing SOI marker 0xFFD8)')
  }

  const kept: Buffer[] = [input.subarray(0, 2)]
  const strippedMarkers: string[] = []
  let offset = 2

  while (offset < input.length) {
    if (input[offset] !== 0xff) {
      throw new Error(`Invalid JPEG stream at byte offset ${offset}: expected 0xFF marker prefix`)
    }

    const markerStart = offset
    // Skip any 0xFF fill bytes preceding the marker byte.
    while (offset < input.length && input[offset] === 0xff) {
      offset += 1
    }
    if (offset >= input.length) {
      throw new Error('Truncated JPEG marker at end of file')
    }

    const marker = input[offset]
    offset += 1

    // Start of Scan (0xDA): remaining bytes are entropy-coded image data + EOI.
    if (marker === 0xda) {
      kept.push(input.subarray(markerStart))
      break
    }

    // End of Image (0xD9).
    if (marker === 0xd9) {
      kept.push(input.subarray(markerStart, offset))
      break
    }

    if (isStandaloneJpegMarker(marker)) {
      kept.push(input.subarray(markerStart, offset))
      continue
    }

    if (offset + 2 > input.length) {
      throw new Error(`Truncated JPEG segment length for marker 0xFF${marker.toString(16).toUpperCase()}`)
    }

    const segmentLength = input.readUInt16BE(offset)
    if (segmentLength < 2 || offset + segmentLength > input.length) {
      throw new Error(
        `Invalid JPEG segment length ${segmentLength} for marker 0xFF${marker.toString(16).toUpperCase()} at offset ${markerStart}`,
      )
    }

    const segmentEnd = offset + segmentLength
    if (isSensitiveJpegMarker(marker)) {
      strippedMarkers.push(`0xFF${marker.toString(16).toUpperCase().padStart(2, '0')}`)
    } else {
      kept.push(input.subarray(markerStart, segmentEnd))
    }
    offset = segmentEnd
  }

  return {
    buffer: Buffer.concat(kept),
    strippedMarkers,
  }
}

/**
 * Verifies that a JPEG buffer contains no APP1-APP15 (EXIF/GPS/XMP/IPTC) or COM
 * metadata segments before SOS.
 */
export function assertNoJpegSensitiveMetadata(buffer: Buffer): void {
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new Error('JPEG verification failed: missing SOI marker')
  }

  let offset = 2
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw new Error(`JPEG verification failed at offset ${offset}: expected 0xFF`)
    }
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1
    }
    if (offset >= buffer.length) {
      throw new Error('JPEG verification failed: truncated marker')
    }
    const marker = buffer[offset]
    offset += 1

    if (marker === 0xda || marker === 0xd9) {
      return
    }
    if (isStandaloneJpegMarker(marker)) {
      continue
    }
    if (offset + 2 > buffer.length) {
      throw new Error('JPEG verification failed: truncated segment length')
    }
    const segmentLength = buffer.readUInt16BE(offset)
    if (segmentLength < 2 || offset + segmentLength > buffer.length) {
      throw new Error('JPEG verification failed: invalid segment length')
    }
    if (isSensitiveJpegMarker(marker)) {
      throw new Error(
        `JPEG verification failed: sensitive metadata marker 0xFF${marker.toString(16).toUpperCase().padStart(2, '0')} remained`,
      )
    }
    offset += segmentLength
  }
}

/**
 * Strips eXIf, tEXt, iTXt, and zTXt metadata chunks from a PNG buffer while
 * keeping all image/color chunks intact (each chunk retains its valid CRC).
 */
export function stripPngMetadata(input: Buffer): {
  readonly buffer: Buffer
  readonly strippedMarkers: readonly string[]
} {
  if (input.length < 8 || !input.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Input buffer is not a valid PNG (invalid signature)')
  }

  const kept: Buffer[] = [input.subarray(0, 8)]
  const strippedMarkers: string[] = []
  let offset = 8
  let sawIend = false

  while (offset < input.length) {
    if (offset + 12 > input.length) {
      throw new Error(`Truncated PNG chunk header at byte offset ${offset}`)
    }
    const length = input.readUInt32BE(offset)
    const type = input.subarray(offset + 4, offset + 8).toString('ascii')
    const chunkEnd = offset + 12 + length
    if (chunkEnd > input.length) {
      throw new Error(`Truncated PNG chunk "${type}" of length ${length} at byte offset ${offset}`)
    }

    if (PNG_SENSITIVE_CHUNKS.has(type)) {
      strippedMarkers.push(type)
    } else {
      kept.push(input.subarray(offset, chunkEnd))
    }

    offset = chunkEnd
    if (type === 'IEND') {
      sawIend = true
      break
    }
  }

  if (!sawIend) {
    throw new Error('Invalid PNG stream: missing IEND chunk')
  }

  return {
    buffer: Buffer.concat(kept),
    strippedMarkers,
  }
}

/**
 * Verifies that a PNG buffer contains no eXIf, tEXt, iTXt, or zTXt chunks.
 */
export function assertNoPngSensitiveMetadata(buffer: Buffer): void {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('PNG verification failed: invalid signature')
  }

  let offset = 8
  let sawIend = false
  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) {
      throw new Error('PNG verification failed: truncated chunk header')
    }
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii')
    const chunkEnd = offset + 12 + length
    if (chunkEnd > buffer.length) {
      throw new Error(`PNG verification failed: truncated chunk "${type}"`)
    }
    if (PNG_SENSITIVE_CHUNKS.has(type)) {
      throw new Error(`PNG verification failed: sensitive metadata chunk "${type}" remained`)
    }
    offset = chunkEnd
    if (type === 'IEND') {
      sawIend = true
      break
    }
  }
  if (!sawIend) {
    throw new Error('PNG verification failed: missing IEND chunk')
  }
}

/**
 * Strips EXIF and XMP RIFF chunks from a WebP buffer, updates the RIFF size
 * header, and clears the corresponding EXIF/XMP flags in any VP8X chunk.
 */
export function stripWebpMetadata(input: Buffer): {
  readonly buffer: Buffer
  readonly strippedMarkers: readonly string[]
} {
  if (
    input.length < 12 ||
    input.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    input.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    throw new Error('Input buffer is not a valid WebP (missing RIFF/WEBP header)')
  }

  const declaredRiffSize = input.readUInt32LE(4)
  if (declaredRiffSize + 8 !== input.length) {
    throw new Error(
      `Invalid WebP RIFF size header: declared ${declaredRiffSize}, actual ${input.length - 8}`,
    )
  }

  const kept: Buffer[] = []
  const vp8xChunks: Buffer[] = []
  const strippedMarkers: string[] = []
  let offset = 12

  while (offset < input.length) {
    if (offset + 8 > input.length) {
      throw new Error(`Truncated WebP chunk header at byte offset ${offset}`)
    }
    const fourcc = input.subarray(offset, offset + 4).toString('ascii')
    const chunkSize = input.readUInt32LE(offset + 4)
    const payloadEnd = offset + 8 + chunkSize
    const chunkEnd = payloadEnd + (chunkSize & 1)
    if (payloadEnd > input.length || chunkEnd > input.length) {
      throw new Error(
        `Truncated WebP chunk "${fourcc}" of size ${chunkSize} at byte offset ${offset}`,
      )
    }

    if (WEBP_SENSITIVE_CHUNKS.has(fourcc)) {
      strippedMarkers.push(fourcc.trim())
    } else if (fourcc === 'VP8X') {
      if (chunkSize !== 10) {
        throw new Error(`Invalid WebP VP8X chunk size ${chunkSize} (expected 10)`)
      }
      const copy = Buffer.from(input.subarray(offset, chunkEnd))
      vp8xChunks.push(copy)
      kept.push(copy)
    } else {
      kept.push(input.subarray(offset, chunkEnd))
    }

    offset = chunkEnd
  }

  for (const vp8x of vp8xChunks) {
    vp8x[8] = vp8x[8] & ~(WEBP_VP8X_XMP_FLAG | WEBP_VP8X_EXIF_FLAG)
  }

  const body = Buffer.concat(kept)
  const header = Buffer.alloc(12)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(4 + body.length, 4)
  header.write('WEBP', 8, 'ascii')

  return {
    buffer: Buffer.concat([header, body]),
    strippedMarkers,
  }
}

/**
 * Verifies that a WebP buffer has a valid RIFF size header, no EXIF/XMP chunks,
 * and no stale EXIF/XMP flags in VP8X.
 */
export function assertNoWebpSensitiveMetadata(buffer: Buffer): void {
  if (
    buffer.length < 12 ||
    buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    throw new Error('WebP verification failed: missing RIFF/WEBP header')
  }
  const declaredRiffSize = buffer.readUInt32LE(4)
  if (declaredRiffSize + 8 !== buffer.length) {
    throw new Error('WebP verification failed: mismatched RIFF size header')
  }

  let offset = 12
  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) {
      throw new Error('WebP verification failed: truncated chunk header')
    }
    const fourcc = buffer.subarray(offset, offset + 4).toString('ascii')
    const chunkSize = buffer.readUInt32LE(offset + 4)
    const payloadEnd = offset + 8 + chunkSize
    const chunkEnd = payloadEnd + (chunkSize & 1)
    if (payloadEnd > buffer.length || chunkEnd > buffer.length) {
      throw new Error(`WebP verification failed: truncated chunk "${fourcc}"`)
    }
    if (WEBP_SENSITIVE_CHUNKS.has(fourcc)) {
      throw new Error(`WebP verification failed: sensitive metadata chunk "${fourcc.trim()}" remained`)
    }
    if (fourcc === 'VP8X') {
      if (chunkSize !== 10) {
        throw new Error(`WebP verification failed: invalid VP8X chunk size ${chunkSize}`)
      }
      if ((buffer[offset + 8] & (WEBP_VP8X_XMP_FLAG | WEBP_VP8X_EXIF_FLAG)) !== 0) {
        throw new Error('WebP verification failed: VP8X EXIF/XMP flag remained set')
      }
    }
    offset = chunkEnd
  }
}

function usage(): string {
  return [
    'Usage: node scripts/export-public-media.ts --catalog <path> --out <dir> [options]',
    '',
    'Options:',
    '  --catalog <path>          Path to catalog JSON file (required)',
    '  --out <dir>               Output directory for opaque hashed media (required)',
    '  --dry-run                 Process and verify in memory without writing files',
    '  --source-root <dir>       Local root resolving /media/... URLs (default: public)',
    '  --public-base <prefix>    URL prefix for exported assets (default: derived from --out)',
    '  --manifest <path>         Output path for asset-id -> opaque URL manifest (default: content/media-manifest.json)',
    '  --allow-public-manifest   Allow writing the manifest inside public/ (not recommended)',
  ].join('\n')
}

function derivePublicBase(outDir: string, sourceRoot: string): string {
  const rel = path.relative(sourceRoot, outDir)
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    const posixRel = rel.split(path.sep).filter(Boolean).join('/')
    return posixRel.length > 0 ? `/${posixRel}/` : '/'
  }
  return `/${path.basename(outDir)}/`
}

function normalizeUrlPrefix(prefix: string): string {
  let normalized = prefix.trim()
  if (!normalized.startsWith('/')) {
    normalized = `/${normalized}`
  }
  if (!normalized.endsWith('/')) {
    normalized = `${normalized}/`
  }
  return path.posix.normalize(normalized)
}

function isPathInside(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath)
  const resolvedParent = path.resolve(parentDir)
  return resolvedTarget === resolvedParent || resolvedTarget.startsWith(resolvedParent + path.sep)
}

function parseCliArgs(argv: readonly string[]): ExportCliOptions {
  const values = new Map<string, string>()
  let dryRun = false
  let allowPublicManifest = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      dryRun = true
      continue
    }
    if (arg === '--allow-public-manifest') {
      allowPublicManifest = true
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
  const outDirRaw = values.get('out')
  if (!catalogPath || !outDirRaw) {
    throw new Error(`Missing required arguments.\n\n${usage()}`)
  }

  const sourceRoot = path.resolve(REPO_ROOT, values.get('source-root') ?? DEFAULT_SOURCE_ROOT)
  const outDir = path.resolve(REPO_ROOT, outDirRaw)
  const publicBase = normalizeUrlPrefix(
    values.get('public-base') ?? derivePublicBase(outDir, sourceRoot),
  )
  const manifestPath = path.resolve(
    REPO_ROOT,
    values.get('manifest') ?? DEFAULT_MANIFEST_PATH,
  )

  if (!allowPublicManifest && isPathInside(manifestPath, DEFAULT_SOURCE_ROOT)) {
    throw new Error(
      `Refusing to write manifest inside public/ ("${manifestPath}") because it maps asset IDs to opaque filenames. Use a path outside public/ (default: content/media-manifest.json) or pass --allow-public-manifest.`,
    )
  }

  return {
    catalogPath: path.resolve(REPO_ROOT, catalogPath),
    outDir,
    sourceRoot,
    publicBase,
    manifestPath,
    allowPublicManifest,
    dryRun,
  }
}

function resolveSourceFile(assetUrl: string, sourceRoot: string): string {
  if (!assetUrl.startsWith('/') || assetUrl.includes('..') || assetUrl.includes('\\')) {
    throw new Error(`Unsupported or unsafe local media URL "${assetUrl}"`)
  }
  const cleanUrl = assetUrl.split('?')[0]?.split('#')[0] ?? assetUrl
  const resolved = path.resolve(sourceRoot, cleanUrl.slice(1))
  if (!resolved.startsWith(sourceRoot + path.sep)) {
    throw new Error(`Media URL "${assetUrl}" escapes source root "${sourceRoot}"`)
  }
  return resolved
}

function isJpegFile(ext: string, buffer: Buffer): boolean {
  const lower = ext.toLowerCase()
  return lower === '.jpg' || lower === '.jpeg' || (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8)
}

function isPngFile(ext: string, buffer: Buffer): boolean {
  return (
    ext.toLowerCase() === '.png' ||
    (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE))
  )
}

function isWebpFile(ext: string, buffer: Buffer): boolean {
  return (
    ext.toLowerCase() === '.webp' ||
    (buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP')
  )
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2))

  if (!fs.existsSync(options.catalogPath)) {
    throw new Error(`Catalog file not found: "${options.catalogPath}"`)
  }

  const raw = JSON.parse(fs.readFileSync(options.catalogPath, 'utf8')) as Partial<CatalogInput>
  if (!raw || typeof raw.assets !== 'object' || raw.assets === null) {
    throw new Error(`Catalog "${options.catalogPath}" is missing an "assets" map`)
  }

  const assetEntries = Object.values(raw.assets).sort((a, b) => a.id.localeCompare(b.id))
  const manifestAssets: Record<string, string> = {}
  const pendingWrites: Array<{ readonly filePath: string; readonly buffer: Buffer }> = []

  let totalOriginalBytes = 0
  let totalExportBytes = 0
  let totalStrippedMarkers = 0

  console.log(
    `${options.dryRun ? '[DRY RUN] ' : ''}Exporting ${assetEntries.length} asset(s) from ${path.relative(REPO_ROOT, options.catalogPath)} -> ${path.relative(REPO_ROOT, options.outDir)}`,
  )

  for (const asset of assetEntries) {
    const srcPath = resolveSourceFile(asset.url, options.sourceRoot)
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing source media file for asset "${asset.id}": "${srcPath}"`)
    }

    const originalBuffer = fs.readFileSync(srcPath)
    const rawExt = path.extname(srcPath).toLowerCase() || '.bin'
    const ext = rawExt === '.jpeg' ? '.jpg' : rawExt

    let outputBuffer: Buffer = originalBuffer
    let strippedMarkers: readonly string[] = []

    if (isJpegFile(ext, originalBuffer)) {
      const stripped = stripJpegMetadata(originalBuffer)
      assertNoJpegSensitiveMetadata(stripped.buffer)
      outputBuffer = stripped.buffer
      strippedMarkers = stripped.strippedMarkers
    } else if (isPngFile(ext, originalBuffer)) {
      const stripped = stripPngMetadata(originalBuffer)
      assertNoPngSensitiveMetadata(stripped.buffer)
      outputBuffer = stripped.buffer
      strippedMarkers = stripped.strippedMarkers
    } else if (isWebpFile(ext, originalBuffer)) {
      const stripped = stripWebpMetadata(originalBuffer)
      assertNoWebpSensitiveMetadata(stripped.buffer)
      outputBuffer = stripped.buffer
      strippedMarkers = stripped.strippedMarkers
    } else {
      throw new Error(
        `Unsupported media format "${ext}" for asset "${asset.id}": only JPEG, PNG, and WebP are supported for metadata stripping`,
      )
    }

    const hash = crypto.createHash('sha256').update(outputBuffer).digest('hex').slice(0, 16)
    const opaqueFileName = `${hash}${ext}`
    const publicUrl = `${options.publicBase}${opaqueFileName}`
    const destPath = path.join(options.outDir, opaqueFileName)

    manifestAssets[asset.id] = publicUrl
    pendingWrites.push({ filePath: destPath, buffer: outputBuffer })

    totalOriginalBytes += originalBuffer.length
    totalExportBytes += outputBuffer.length
    totalStrippedMarkers += strippedMarkers.length

    const markerNote =
      strippedMarkers.length > 0
        ? `stripped=[${strippedMarkers.join(',')}]`
        : 'metadata=clean'
    console.log(
      `  ${asset.id} -> ${opaqueFileName}  (${formatBytes(originalBuffer.length)} -> ${formatBytes(outputBuffer.length)}, ${markerNote})`,
    )
  }

  // Manifest intentionally excludes private catalog data, geotags, source URLs,
  // labels, reveal notes, alt text, and original filenames.
  const manifest: ExportedManifest = {
    schemaVersion: 1,
    version: path.basename(options.outDir),
    assets: manifestAssets,
  }

  if (!options.dryRun) {
    fs.mkdirSync(options.outDir, { recursive: true })
    for (const item of pendingWrites) {
      fs.writeFileSync(item.filePath, item.buffer)
    }
    fs.mkdirSync(path.dirname(options.manifestPath), { recursive: true })
    fs.writeFileSync(options.manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  }

  console.log(
    `${options.dryRun ? '[DRY RUN] ' : ''}Done: ${assetEntries.length} file(s), ${formatBytes(totalOriginalBytes)} -> ${formatBytes(totalExportBytes)}, strippedMarkers=${totalStrippedMarkers}, manifest=${path.relative(REPO_ROOT, options.manifestPath)}`,
  )
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (isEntrypoint) {
  await main()
}
