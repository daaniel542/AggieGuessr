import fixtureCatalogRaw from '../../content/catalog.fixture.json'
import type { BuildProfile } from '../contracts/catalog.ts'
import { validateCatalogData, type ValidationResult } from './validate.ts'

const releaseCatalogModules = import.meta.glob<unknown>(
  '../../content/catalog.release.json',
  { eager: true, import: 'default' },
)

const RELEASE_CATALOG_KEY = '../../content/catalog.release.json'

/**
 * Loads and validates the build-time catalog for the given profile.
 * Uses static/bundled imports only — never runtime URL switching.
 */
export function loadCatalog(profile: BuildProfile): ValidationResult {
  if (profile === 'fixture') {
    return validateCatalogData(fixtureCatalogRaw, {
      expectedProfile: 'fixture',
    })
  }

  const releaseCatalogRaw = releaseCatalogModules[RELEASE_CATALOG_KEY]
  if (releaseCatalogRaw === undefined) {
    return {
      ok: false,
      issues: [
        {
          code: 'RELEASE_CATALOG_MISSING',
          path: 'content/catalog.release.json',
          message:
            'Release catalog content/catalog.release.json is not present in this build.',
          hint: 'Author content/catalog.release.json with at least 8 photo rounds and 2 walk rounds, then validate with `npm run check:content:release`.',
        },
      ],
    }
  }

  return validateCatalogData(releaseCatalogRaw, {
    expectedProfile: 'release',
  })
}
