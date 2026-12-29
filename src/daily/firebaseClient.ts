import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  connectAuthEmulator,
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  type Auth,
  type User,
} from 'firebase/auth'
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
} from 'firebase/app-check'
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
  type Functions,
} from 'firebase/functions'
import {
  getPacificDateKey,
  type BeginRoundRequest,
  type BeginRoundResponse,
  type DailyBounds,
  type GetDailyRequest,
  type GetDailyResponse,
  type SubmitRoundRequest,
  type SubmitRoundResponse,
} from '../../shared/daily'
import {
  getSafeLocalStorage,
  loadPersonalResults,
  loadStatsSnapshot,
  savePersonalResults,
  type StorageLike,
} from './cache'
import {
  cacheStatsIfPresent,
  mapFirebaseError,
  resolveCompletedMetadata,
} from './firebaseHelpers'
import { createSingleFlight } from './operations'
import {
  DailyClientError,
  type ClientDailyResponse,
  type DailyClient,
  type DailyClientConfig,
  type DailyIdentity,
  type GetDailyOptions,
} from './types'

const connectedAuthApps = new WeakSet<Auth>()
const connectedFunctionApps = new WeakSet<Functions>()
const initializedAppCheckApps = new WeakSet<FirebaseApp>()

function getOrCreateApp(config: DailyClientConfig): FirebaseApp {
  const existing = getApps().find((app) => app.options.projectId === config.projectId)
  if (existing) return existing
  return initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    appId: config.appId,
    ...(config.storageBucket ? { storageBucket: config.storageBucket } : {}),
    ...(config.messagingSenderId
      ? { messagingSenderId: config.messagingSenderId }
      : {}),
    ...(config.measurementId ? { measurementId: config.measurementId } : {}),
  })
}

function maybeInitAppCheck(app: FirebaseApp, config: DailyClientConfig): void {
  if (config.useEmulators || initializedAppCheckApps.has(app)) return
  if (!config.appCheckSiteKey) {
    throw new DailyClientError(
      'app_check_failed',
      'App Check site key is missing for this build.',
      { retryable: false },
    )
  }
  if (
    import.meta.env.DEV &&
    config.appCheckDebugToken &&
    typeof self !== 'undefined'
  ) {
    ;(self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN =
      config.appCheckDebugToken
  }
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(config.appCheckSiteKey),
    isTokenAutoRefreshEnabled: false,
  })
  initializedAppCheckApps.add(app)
}

function resolveInitialUser(auth: Auth): Promise<User | null> {
  if (auth.currentUser) return Promise.resolve(auth.currentUser)
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (user) => {
        unsubscribe()
        resolve(user)
      },
      () => {
        unsubscribe()
        resolve(null)
      },
    )
  })
}

export interface FirebaseDailyClientOptions {
  readonly storage?: StorageLike | null
}

export function createFirebaseDailyClient(
  config: DailyClientConfig,
  options: FirebaseDailyClientOptions = {},
): DailyClient {
  const storage = options.storage !== undefined ? options.storage : getSafeLocalStorage()
  const app = getOrCreateApp(config)
  maybeInitAppCheck(app, config)

  const auth = getAuth(app)
  if (config.useEmulators && !connectedAuthApps.has(auth)) {
    connectAuthEmulator(auth, config.emulators.authHost, {
      disableWarnings: true,
    })
    connectedAuthApps.add(auth)
  }

  const functions = getFunctions(app, config.region)
  if (config.useEmulators && !connectedFunctionApps.has(functions)) {
    connectFunctionsEmulator(
      functions,
      config.emulators.functionsHost,
      config.emulators.functionsPort,
    )
    connectedFunctionApps.add(functions)
  }

  const callGetDaily = httpsCallable<GetDailyRequest, GetDailyResponse>(
    functions,
    'getDaily',
  )
  const callBeginRound = httpsCallable<BeginRoundRequest, BeginRoundResponse>(
    functions,
    'beginRound',
  )
  const callSubmitRound = httpsCallable<SubmitRoundRequest, SubmitRoundResponse>(
    functions,
    'submitRound',
  )

  const singleFlight = createSingleFlight()
  let lastCompletedResponse: GetDailyResponse | null = null
  let lastKnownBounds: DailyBounds | null = null
  let lastKnownScoringVersion: number | null = null

  function completedPointerKey(uid: string, day: string): string {
    return `aggieguessr:daily:v1:completed-ptr:${encodeURIComponent(config.projectId)}:${encodeURIComponent(uid)}:${encodeURIComponent(day)}`
  }

  function readCompletedPointer(uid: string, day: string): { revision: string; bounds: GetDailyResponse['bounds']; scoringVersion: number } | null {
    if (!storage) return null
    try {
      const raw = storage.getItem(completedPointerKey(uid, day))
      if (!raw) return null
      const parsed = JSON.parse(raw) as { revision?: unknown; bounds?: GetDailyResponse['bounds']; scoringVersion?: unknown }
      if (typeof parsed.revision !== 'string' || !parsed.bounds) return null
      return {
        revision: parsed.revision,
        bounds: parsed.bounds,
        scoringVersion: typeof parsed.scoringVersion === 'number' ? parsed.scoringVersion : 1,
      }
    } catch {
      return null
    }
  }

  function writeCompletedPointer(
    uid: string,
    day: string,
    revision: string,
    bounds: GetDailyResponse['bounds'],
    scoringVersion: number,
  ): void {
    if (!storage) return
    try {
      storage.setItem(
        completedPointerKey(uid, day),
        JSON.stringify({ revision, bounds, scoringVersion }),
      )
    } catch {
      // Ignore storage errors.
    }
  }

  async function ensureSignedIn(): Promise<DailyIdentity> {
    return singleFlight.run('auth', async () => {
      const existing = await resolveInitialUser(auth)
      if (existing) {
        return { projectId: config.projectId, uid: existing.uid }
      }
      const cred = await signInAnonymously(auth)
      return { projectId: config.projectId, uid: cred.user.uid }
    })
  }

  function cacheResponseSideEffects(
    uid: string,
    response: GetDailyResponse | SubmitRoundResponse,
  ): void {
    const nowMs = response.serverTimeMs
    if ('bounds' in response) {
      lastKnownBounds = response.bounds
    }
    if ('scoringVersion' in response) {
      lastKnownScoringVersion = response.scoringVersion
    }
    if (response.status === 'completed') {
      cacheStatsIfPresent(storage, {
        projectId: config.projectId,
        day: response.day,
        revision: response.revision,
        stats: response.stats,
        fetchedAtMs: nowMs,
        resetAtMs: response.resetAtMs,
      })
      savePersonalResults(storage, {
        projectId: config.projectId,
        uid,
        day: response.day,
        revision: response.revision,
        status: response.status,
        totalRounds:
          'totalRounds' in response ? response.totalRounds : response.results.length,
        results: response.results,
        totalScore: response.totalScore,
        resetAtMs: response.resetAtMs,
        cachedAtMs: nowMs,
      })
      const { bounds, scoringVersion } = resolveCompletedMetadata(
        response,
        { bounds: lastKnownBounds, scoringVersion: lastKnownScoringVersion },
        lastCompletedResponse,
      )
      writeCompletedPointer(uid, response.day, response.revision, bounds, scoringVersion)
    }
  }

  return {
    mode: 'firebase',
    projectId: config.projectId,

    getIdentity: ensureSignedIn,

    async getDaily(opts: GetDailyOptions = {}): Promise<ClientDailyResponse> {
      const key = `getDaily:${opts.day ?? 'today'}:${opts.bypassStatsCache || opts.forceRefresh ? 'fresh' : 'cached'}`
      return singleFlight.run(key, async () => {
        const identity = await ensureSignedIn()
        const nowMs = Date.now()
        const targetDay = opts.day ?? getPacificDateKey(nowMs)

        // Zero extra calls when a completed game already has fresh cached stats
        // within the 5-minute TTL window (capped at Pacific midnight), including
        // across full page reloads.
        if (!opts.bypassStatsCache && !opts.forceRefresh) {
          if (
            lastCompletedResponse &&
            lastCompletedResponse.day === targetDay &&
            nowMs < lastCompletedResponse.resetAtMs
          ) {
            const cachedStats = loadStatsSnapshot(storage, {
              projectId: config.projectId,
              day: lastCompletedResponse.day,
              revision: lastCompletedResponse.revision,
              nowMs,
            })
            if (cachedStats && !cachedStats.stale) {
              return {
                ...lastCompletedResponse,
                serverTimeMs: nowMs,
                cachedAtMs: cachedStats.snapshot.fetchedAtMs,
                stats: cachedStats.snapshot.stats,
              }
            }
          }

          const pointer = readCompletedPointer(identity.uid, targetDay)
          if (pointer) {
            const cachedPersonal = loadPersonalResults(storage, {
              projectId: config.projectId,
              uid: identity.uid,
              day: targetDay,
              revision: pointer.revision,
              nowMs,
            })
            const cachedStats = loadStatsSnapshot(storage, {
              projectId: config.projectId,
              day: targetDay,
              revision: pointer.revision,
              nowMs,
            })
            if (cachedPersonal && cachedStats && !cachedStats.stale) {
              const hydrated: ClientDailyResponse = {
                serverTimeMs: nowMs,
                cachedAtMs: cachedStats.snapshot.fetchedAtMs,
                day: cachedPersonal.day,
                resetAtMs: cachedPersonal.resetAtMs,
                revision: cachedPersonal.revision,
                scoringVersion: pointer.scoringVersion,
                bounds: pointer.bounds,
                totalRounds: cachedPersonal.totalRounds,
                status: cachedPersonal.status,
                currentIndex: cachedPersonal.totalRounds,
                currentDeadlineMs: null,
                currentMedia: null,
                results: cachedPersonal.results,
                totalScore: cachedPersonal.totalScore,
                stats: cachedStats.snapshot.stats,
              }
              lastCompletedResponse = hydrated
              return hydrated
            }
          }
        }

        try {
          const request: GetDailyRequest = opts.day ? { day: opts.day } : {}
          const result = await callGetDaily(request)
          const response = result.data
          cacheResponseSideEffects(identity.uid, response)
          if (response.status === 'completed') {
            lastCompletedResponse = response
          } else {
            lastCompletedResponse = null
          }
          return response
        } catch (error) {
          throw mapFirebaseError(error)
        }
      })
    },

    async beginRound(request: BeginRoundRequest): Promise<BeginRoundResponse> {
      await ensureSignedIn()
      try {
        const result = await callBeginRound(request)
        return result.data
      } catch (error) {
        throw mapFirebaseError(error)
      }
    },

    async submitRound(request: SubmitRoundRequest): Promise<SubmitRoundResponse> {
      const identity = await ensureSignedIn()
      try {
        const result = await callSubmitRound(request)
        const response = result.data
        cacheResponseSideEffects(identity.uid, response)
        if (response.status === 'completed') {
          const { bounds, scoringVersion } = resolveCompletedMetadata(
            response,
            { bounds: lastKnownBounds, scoringVersion: lastKnownScoringVersion },
            lastCompletedResponse,
          )
          lastCompletedResponse = {
            serverTimeMs: response.serverTimeMs,
            day: response.day,
            resetAtMs: response.resetAtMs,
            revision: response.revision,
            scoringVersion,
            bounds,
            totalRounds: response.results.length,
            status: response.status,
            currentIndex: response.nextIndex,
            currentDeadlineMs: null,
            currentMedia: null,
            results: response.results,
            totalScore: response.totalScore,
            stats: response.stats,
          }
        }
        return response
      } catch (error) {
        throw mapFirebaseError(error)
      }
    },
  }
}
