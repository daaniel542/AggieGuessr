import type { Catalog } from '../contracts'
import type { DailyPoint } from '../../shared/daily'
import { createFixtureDailyClient } from './fixtureClient'
import { DailyClientError, type DailyClient, type DailyClientConfig } from './types'

const DEFAULT_REGION = 'us-west1'

function parseHostPort(
  raw: string | undefined,
  fallbackHost: string,
  fallbackPort: number,
): { host: string; port: number } {
  if (!raw) return { host: fallbackHost, port: fallbackPort }
  const cleaned = raw.replace(/^https?:\/\//, '')
  const [hostPart, portPart] = cleaned.split(':')
  const parsedPort = Number(portPart)
  return {
    host: hostPart || fallbackHost,
    port: Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : fallbackPort,
  }
}

export function getFirebaseDailyEnvConfig(): DailyClientConfig | null {
  const isDev = import.meta.env.DEV
  const useEmulators = isDev && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || ''
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() || ''
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || ''
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim() || ''

  if (useEmulators) {
    const resolvedProjectId = 'demo-aggieguessr'
    const authHostRaw = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST?.trim()
    const authHost = authHostRaw
      ? authHostRaw.startsWith('http')
        ? authHostRaw
        : `http://${authHostRaw}`
      : 'http://127.0.0.1:9099'
    const fnEndpoint = parseHostPort(
      import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST?.trim(),
      '127.0.0.1',
      5001,
    )
    return {
      projectId: resolvedProjectId,
      region: import.meta.env.VITE_FIREBASE_REGION?.trim() || DEFAULT_REGION,
      apiKey: 'demo-api-key',
      authDomain: `${resolvedProjectId}.firebaseapp.com`,
      appId: '1:000000000000:web:demoaggieguessr',
      useEmulators: true,
      emulators: {
        authHost,
        functionsHost: fnEndpoint.host,
        functionsPort: fnEndpoint.port,
      },
    }
  }

  if (!projectId || !apiKey || !authDomain || !appId) {
    return null
  }

  const rawDebugToken = isDev
    ? import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN?.trim()
    : undefined
  const appCheckDebugToken =
    rawDebugToken === 'true'
      ? true
      : rawDebugToken && rawDebugToken !== 'false'
        ? rawDebugToken
        : undefined

  return {
    projectId,
    region: import.meta.env.VITE_FIREBASE_REGION?.trim() || DEFAULT_REGION,
    apiKey,
    authDomain,
    appId,
    ...(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim()
      ? { storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET.trim() }
      : {}),
    ...(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim()
      ? { messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID.trim() }
      : {}),
    ...(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim()
      ? { measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID.trim() }
      : {}),
    ...(import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim()
      ? { appCheckSiteKey: import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY.trim() }
      : {}),
    ...(appCheckDebugToken !== undefined ? { appCheckDebugToken } : {}),
    useEmulators: false,
    emulators: {
      authHost: 'http://127.0.0.1:9099',
      functionsHost: '127.0.0.1',
      functionsPort: 5001,
    },
  }
}

function configuredBackend(): DailyClientConfig | null {
  const config = getFirebaseDailyEnvConfig()
  return __BUILD_PROFILE__ === 'fixture' && !config?.useEmulators ? null : config
}

export function isFirebaseDailyConfigured(): boolean {
  return configuredBackend() !== null
}

export async function loadDailyClient(
  catalog: Catalog | null,
  options?: {
    readonly distanceMeters?: (a: DailyPoint, b: DailyPoint) => number
  },
): Promise<DailyClient> {
  const firebaseConfig = configuredBackend()
  if (firebaseConfig) {
    const { createFirebaseDailyClient } = await import('./firebaseClient')
    return createFirebaseDailyClient(firebaseConfig)
  }

  if (__BUILD_PROFILE__ === 'fixture' && catalog) {
    return createFixtureDailyClient(catalog, {
      distanceMeters: options?.distanceMeters,
    })
  }

  throw new DailyClientError(
    'challenge_missing',
    'Daily challenge service is not configured for this build.',
    { retryable: false },
  )
}
