import catalogJson from '@catalog?raw'
import type { BuildProfile } from '../contracts/catalog.ts'
import { validateCatalogData, type ValidationResult } from './validate.ts'

// Vite resolves this import to exactly one catalog for the selected build.
export function loadCatalog(profile: BuildProfile): ValidationResult {
  return validateCatalogData(JSON.parse(catalogJson), { expectedProfile: profile })
}
