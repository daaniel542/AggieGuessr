import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'

it('rejects raw fixture paths for a live project before publishing', () => {
  const result = spawnSync(process.execPath, [
    'scripts/publish-daily.ts', '--dry-run', '--project', 'release-test',
    '--catalog', 'content/catalog.fixture.json', '--start', '2026-12-29', '--days', '1',
  ], { encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: '' } })
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('path excluded from release builds')
})
