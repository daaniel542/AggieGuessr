import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from 'vite'
import { expect, it, vi } from 'vitest'

it.each([
  ['VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', 'synthetic-test-value'],
  ['VITE_USE_FIREBASE_EMULATORS', 'true'],
])('rejects %s from local environment files before bundling', async (key, value) => {
  const envDir = mkdtempSync(join(tmpdir(), 'daily-build-'))
  try {
    // Vitest imports the checkout's VITE_* settings into process.env, which
    // takes precedence over even a separate build's local environment file.
    vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', undefined)
    vi.stubEnv('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', undefined)
    writeFileSync(join(envDir, '.env.local'), key + '=' + value)
    await expect(resolveConfig({
      envDir, configFile: 'vite.config.ts', mode: 'production',
    }, 'build')).rejects.toThrow(key)
  } finally {
    vi.unstubAllEnvs()
    rmSync(envDir, { recursive: true, force: true })
  }
})
