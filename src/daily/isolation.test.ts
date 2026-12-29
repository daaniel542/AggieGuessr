import { afterEach, expect, it, vi } from 'vitest'
import { getFirebaseDailyEnvConfig, isFirebaseDailyConfigured } from './config'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('keeps fixtures offline even with a configured Firebase project', () => {
  vi.stubGlobal('__BUILD_PROFILE__', 'fixture')
  vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', 'false')
  for (const key of ['PROJECT_ID', 'API_KEY', 'AUTH_DOMAIN', 'APP_ID']) {
    vi.stubEnv('VITE_FIREBASE_' + key, 'configured')
  }
  expect(isFirebaseDailyConfigured()).toBe(false)
})

it('uses only demo credentials for explicit emulator sessions', () => {
  vi.stubEnv('DEV', true)
  vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', 'true')
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'configured')
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'configured')
  expect(getFirebaseDailyEnvConfig()).toMatchObject({
    projectId: 'demo-aggieguessr', apiKey: 'demo-api-key', useEmulators: true,
  })
})
