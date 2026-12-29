import { cpSync, existsSync, readFileSync } from 'node:fs'
import { basename, resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

interface RawCatalogAsset {
  readonly url: string
  readonly alt?: string
  readonly credit?: {
    readonly sourceUrl: string
    readonly creator: string
    readonly license: string
    readonly licenseUrl?: string
    readonly edits: string
    readonly verifiedAt: string
  }
}

interface RawCatalog {
  readonly homepageCoverAssetId?: string
  readonly assets?: Readonly<Record<string, RawCatalogAsset>>
}

const EMPTY_CATALOG_VIRTUAL_ID = 'virtual:empty-catalog'
const RESOLVED_EMPTY_CATALOG_ID = '\0' + EMPTY_CATALOG_VIRTUAL_ID

function readReleaseCoverAsset(catalogPath: string): {
  url: string
  alt: string
  credit?: RawCatalogAsset['credit']
} | null {
  if (!existsSync(catalogPath)) return null
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as RawCatalog
  const coverId = catalog.homepageCoverAssetId
  const cover = coverId ? catalog.assets?.[coverId] : undefined
  if (!cover || typeof cover.url !== 'string') return null
  return {
    url: cover.url,
    alt: typeof cover.alt === 'string' ? cover.alt : 'UC Davis campus',
    ...(cover.credit ? { credit: cover.credit } : {}),
  }
}

export default defineConfig(({ mode }) => {
  const profile = mode === 'fixture' ? 'fixture' : 'release'
  const catalogPath = resolve(`content/catalog.${profile}.json`)
  const releaseCover = profile === 'release' ? readReleaseCoverAsset(catalogPath) : null

  return {
    plugins: [
      react(),
      {
        name: 'empty-release-catalog',
        resolveId(id) {
          if (profile === 'release' && id === '@catalog?raw') {
            return RESOLVED_EMPTY_CATALOG_ID
          }
          return null
        },
        load(id) {
          if (id === RESOLVED_EMPTY_CATALOG_ID) {
            return 'export default ""'
          }
          return null
        },
      },
      {
        name: 'release-build-guards',
        apply: 'build',
        configResolved(config) {
          if (profile !== 'release') return
          const env = config.env
          if (env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN?.trim()) {
            throw new Error(
              'Refusing to run a release build with VITE_FIREBASE_APPCHECK_DEBUG_TOKEN set.',
            )
          }
          if (env.VITE_USE_FIREBASE_EMULATORS === 'true') {
            throw new Error(
              'Refusing to run a release build with VITE_USE_FIREBASE_EMULATORS=true.',
            )
          }
        },
      },
      {
        name: 'copy-reviewed-media',
        apply: 'build',
        writeBundle({ dir }) {
          if (!dir) throw new Error('Missing Vite output directory')
          const publicDir = resolve('public')
          cpSync(publicDir, dir, {
            recursive: true,
            filter: (source) =>
              source !== resolve(publicDir, 'media') && basename(source) !== 'manifest.json',
          })

          // Production daily builds serve versioned/opaque media exported by
          // `scripts/export-public-media.ts`; never copy raw catalog media or
          // answer-bearing filenames into `dist/`.
          if (profile === 'fixture') {
            const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as {
              assets: Record<string, { url: string }>
            }
            for (const { url } of Object.values(catalog.assets)) {
              const source = resolve(publicDir, '.' + url)
              if (!source.startsWith(resolve(publicDir, 'media', profile) + sep)) {
                throw new Error(`Expected media under /media/${profile}/, received ${url}`)
              }
              cpSync(source, resolve(dir, '.' + url))
            }
          } else {
            const mediaRoot = resolve(publicDir, 'media')
            if (existsSync(mediaRoot)) {
              cpSync(mediaRoot, resolve(dir, 'media'), {
                recursive: true,
                filter: (source) => {
                  const fixtureDir = resolve(mediaRoot, 'fixture')
                  const releaseDir = resolve(mediaRoot, 'release')
                  return (
                    basename(source) !== 'manifest.json' &&
                    source !== fixtureDir &&
                    !source.startsWith(fixtureDir + sep) &&
                    source !== releaseDir &&
                    !source.startsWith(releaseDir + sep)
                  )
                },
              })
            }
            // If a release cover exists under /media/release/, copy only that single file.
            if (releaseCover?.url.startsWith('/media/release/')) {
              const coverSource = resolve(publicDir, '.' + releaseCover.url)
              if (existsSync(coverSource)) {
                cpSync(coverSource, resolve(dir, '.' + releaseCover.url))
              }
            }
          }
        },
      },
    ],
    resolve: {
      alias:
        profile === 'fixture'
          ? [{ find: /^@catalog\?raw$/, replacement: `${catalogPath}?raw` }]
          : [],
    },
    define: {
      __BUILD_PROFILE__: JSON.stringify(profile),
      __RELEASE_COVER__: JSON.stringify(releaseCover),
    },
    build: {
      copyPublicDir: false,
      outDir: profile === 'fixture' ? 'dist-fixture' : 'dist',
    },
  }
})
