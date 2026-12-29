import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  DAILY_ROUND_COUNT,
  DAILY_ROUND_DURATION_SECONDS,
  DEFAULT_DAILY_BOUNDS,
  MAX_ROUND_POINTS,
  type DailyAttemptStatus,
  type DailyBounds,
  type DailyDateKey,
  type DailyPoint,
  type DailyRoundResult,
  type DailySafeMedia,
  type DailyStatsSummary,
} from '../shared/daily'
import {
  LOAD_TIMEOUT_MS,
  type AppError,
  type Asset,
  type Credit,
  type CreditEntry,
  type Phase,
  type Point,
  type Round,
  type RoundResult,
  type SceneStatus,
} from './contracts'
import { loadCatalog } from './content/loader'
import {
  cacheStatsIfPresent,
  canStartBeginRound,
  clearPendingOperation,
  clearPendingPin,
  createDailySyncChannel,
  createOperationId,
  DailyClientError,
  getSafeLocalStorage,
  loadDailyClient,
  loadPendingOperation,
  loadPendingPin,
  loadStatsSnapshot,
  retryWithBackoff,
  savePendingOperation,
  savePendingPin,
  savePersonalResults,
  shouldResetActiveRoundOnSync,
  type ClientDailyResponse,
  type DailyClient,
  type DailyIdentity,
  type PendingOperation,
} from './daily'
import {
  computeRemainingSeconds,
  isCriticalTime,
  isWarningTime,
} from './game'
import { CampusMap, leafletDistanceMeters } from './map'
import { SceneViewer } from './scenes'
import { GameHud, Home, Recap, RevealPanel } from './screens'

const DEFAULT_SCENE_STATUS: SceneStatus = {
  isWalk: false,
  isFallback: false,
  currentNodeId: null,
  canReset: false,
  fallbackMessage: null,
  stepError: null,
}

const MAX_TIMEOUT_MS = 2_147_483_647

interface DailySession {
  readonly projectId: string
  readonly uid: string
  readonly day: DailyDateKey
  readonly revision: string
  readonly resetAtMs: number
  readonly serverOffsetMs: number
  readonly bounds: DailyBounds
  readonly totalRounds: number
  readonly status: DailyAttemptStatus
  readonly currentIndex: number
  readonly currentDeadlineMs: number | null
  readonly currentMedia: DailySafeMedia | null
  readonly results: readonly DailyRoundResult[]
  readonly totalScore: number
  readonly stats: DailyStatsSummary | null
  readonly statsState: 'ready' | 'loading' | 'unavailable'
  readonly statsUpdatedAtMs: number | null
}

function toSafeViewerRound(media: DailySafeMedia): Round {
  if (media.round.kind === 'photo') {
    return {
      kind: 'photo',
      id: media.round.id,
      label: '',
      assetId: media.round.assetId,
      camera: { lat: 0, lng: 0 },
    }
  }
  return {
    kind: 'walk',
    id: media.round.id,
    label: '',
    startNodeId: media.round.startNodeId,
    initialYaw: media.round.initialYaw,
    initialPitch: media.round.initialPitch,
    fallbackAssetId: media.round.fallbackAssetId,
    nodes: media.round.nodes.map((node) => ({
      id: node.id,
      sphereAssetId: node.sphereAssetId,
      links: [...node.links],
      camera: { lat: 0, lng: 0 },
    })),
  }
}

function toViewerAssets(
  media: DailySafeMedia,
): Readonly<Record<string, Asset>> {
  return media.assets as unknown as Readonly<Record<string, Asset>>
}

function toRoundResult(result: DailyRoundResult): RoundResult {
  return {
    roundId: result.roundId,
    roundNumber: result.roundNumber,
    label: result.label,
    kind: result.kind,
    startPoint: result.startPoint,
    guessPoint: result.guessPoint,
    distanceMeters: result.distanceMeters,
    points: result.points,
    reason: result.reason,
    ...(result.revealNote !== undefined
      ? { revealNote: result.revealNote }
      : {}),
  }
}

function buildPhotosByRound(
  results: readonly DailyRoundResult[],
  fallbackAssets?: Readonly<Record<string, Asset>>,
): Record<string, Asset> {
  const out: Record<string, Asset> = {}
  for (const result of results) {
    if (result.media) {
      const assetId =
        result.media.round.kind === 'photo'
          ? result.media.round.assetId
          : result.media.round.fallbackAssetId
      const asset = result.media.assets[assetId]
      if (asset) {
        out[result.roundId] = asset as unknown as Asset
        continue
      }
    }
    if (fallbackAssets) {
      // Only used if a legacy fixture result omits embedded safe media.
      const candidate = Object.values(fallbackAssets).find(
        (asset) => asset.kind === 'photo' && asset.id.includes(result.roundId),
      )
      if (candidate) {
        out[result.roundId] = candidate
      }
    }
  }
  return out
}

function buildCredits(results: readonly DailyRoundResult[]): CreditEntry[] {
  const entries: CreditEntry[] = []
  const seen = new Set<string>()
  for (const result of results) {
    if (!result.media) continue
    for (const asset of Object.values(result.media.assets)) {
      const key = `${result.roundId}:${asset.id}`
      if (seen.has(key)) continue
      seen.add(key)
      entries.push({
        roundId: result.roundId,
        id: asset.id,
        label: `${result.label} (Round ${result.roundNumber})`,
        credit: asset.credit as unknown as Credit,
      })
    }
  }
  return entries
}

function errorMessageOf(error: unknown, fallback: string): string {
  if (error instanceof DailyClientError) return error.message
  if (error instanceof Error && error.message.length > 0) return error.message
  return fallback
}

function isReconcileError(error: unknown): boolean {
  return (
    error instanceof DailyClientError &&
    (error.code === 'stale_day' ||
      error.code === 'stale_revision' ||
      error.code === 'round_out_of_order' ||
      error.code === 'attempt_expired' ||
      error.code === 'attempt_completed')
  )
}

export function App() {
  const catalogResult = useMemo(
    () => (__BUILD_PROFILE__ === 'fixture' ? loadCatalog(__BUILD_PROFILE__) : null),
    [],
  )
  const catalog = catalogResult?.ok ? catalogResult.catalog : null
  const storage = useMemo(() => getSafeLocalStorage(), [])
  const syncChannelRef = useRef<ReturnType<typeof createDailySyncChannel> | null>(null)
  const loadGenerationRef = useRef(0)

  const clientRef = useRef<DailyClient | null>(null)
  const identityRef = useRef<DailyIdentity | null>(null)
  const sessionRef = useRef<DailySession | null>(null)
  const pendingNextMediaRef = useRef<DailySafeMedia | null>(null)
  const beginLockKeyRef = useRef<string | null>(null)
  const beginGenerationRef = useRef(0)
  const beginReconcileAttemptsRef = useRef(new Map<string, number>())
  const timeoutSubmittedKeyRef = useRef<string | null>(null)
  const pendingSubmitActiveRef = useRef(false)
  const submitLockRef = useRef<symbol | null>(null)
  const startLockRef = useRef(false)
  const midnightReloadedDayRef = useRef<string | null>(null)
  const phaseRef = useRef<Phase>('home')

  const [session, setSession] = useState<DailySession | null>(null)
  const [phase, setPhase] = useState<Phase>('home')
  const [booting, setBooting] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [roundToken, setRoundToken] = useState(0)
  const [activeMedia, setActiveMedia] = useState<DailySafeMedia | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [activeDeadlineMs, setActiveDeadlineMs] = useState<number | null>(null)
  const [mapReadyToken, setMapReadyToken] = useState<number | null>(null)
  const [sceneReadyToken, setSceneReadyToken] = useState<number | null>(null)
  const [guessPoint, setGuessPoint] = useState<Point | null>(null)
  const [revealedResult, setRevealedResult] = useState<DailyRoundResult | null>(
    null,
  )
  const [roundError, setRoundError] = useState<AppError | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [frozenRemainingSeconds, setFrozenRemainingSeconds] = useState<
    number | null
  >(null)
  const [mapHidden, setMapHidden] = useState(false)
  const [mapExpanded, setMapExpanded] = useState(false)
  const [revealCollapsedByUser, setRevealCollapsedByUser] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)
  const [sceneStatus, setSceneStatus] = useState<SceneStatus>(
    DEFAULT_SCENE_STATUS,
  )
  const [pinFeedback, setPinFeedback] = useState<string | null>(null)
  const expandButtonRef = useRef<HTMLButtonElement | null>(null)

  const setSessionSync = useCallback((next: DailySession | null) => {
    sessionRef.current = next
    setSession(next)
  }, [])

  const setPhaseSync = useCallback((next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  useEffect(() => {
    if (phase !== 'home' || !session) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [phase, session])

  const resetRoundUiState = useCallback(() => {
    setMapHidden(false)
    setPinFeedback(null)
    setSceneStatus(DEFAULT_SCENE_STATUS)
    setFrozenRemainingSeconds(null)
    setRevealCollapsedByUser(false)
    setRoundError(null)
  }, [])

  const applyDailyResponse = useCallback(
    (
      client: DailyClient,
      identity: DailyIdentity,
      response: ClientDailyResponse,
      options?: { preserveStats?: boolean; statsStateOverride?: 'ready' | 'unavailable' },
    ): DailySession => {
      const localNow = Date.now()
      setNowMs(localNow)
      const fetchedAtMs = response.cachedAtMs ?? response.serverTimeMs
      const serverOffsetMs = response.serverTimeMs - localNow
      const previous = sessionRef.current

      let stats = response.stats
      let statsUpdatedAtMs: number | null =
        response.stats?.updatedAtMs ?? (response.status === 'completed' ? response.serverTimeMs : null)
      let statsState: 'ready' | 'loading' | 'unavailable' =
        response.stats !== null ? 'ready' : 'unavailable'

      if (response.status === 'completed') {
        if (response.stats !== null) {
          cacheStatsIfPresent(storage, {
            projectId: client.projectId,
            day: response.day,
            revision: response.revision,
            stats: response.stats,
            fetchedAtMs,
            resetAtMs: response.resetAtMs,
          })
          statsState = options?.statsStateOverride ?? 'ready'
        } else if (options?.preserveStats) {
          const cached = loadStatsSnapshot(storage, {
            projectId: client.projectId,
            day: response.day,
            revision: response.revision,
            nowMs: response.serverTimeMs,
          })
          if (cached?.snapshot.stats) {
            stats = cached.snapshot.stats
            statsUpdatedAtMs = cached.snapshot.fetchedAtMs
            statsState = cached.stale ? 'unavailable' : 'ready'
          } else if (previous?.stats && previous.day === response.day) {
            stats = previous.stats
            statsUpdatedAtMs = previous.statsUpdatedAtMs
            statsState = 'unavailable'
          }
        }
        savePersonalResults(storage, {
          projectId: client.projectId,
          uid: identity.uid,
          day: response.day,
          revision: response.revision,
          status: response.status,
          totalRounds: response.totalRounds,
          results: response.results,
          totalScore: response.totalScore,
          resetAtMs: response.resetAtMs,
          cachedAtMs: fetchedAtMs,
        })
      }

      const nextSession: DailySession = {
        projectId: client.projectId,
        uid: identity.uid,
        day: response.day,
        revision: response.revision,
        resetAtMs: response.resetAtMs,
        serverOffsetMs,
        bounds: response.bounds,
        totalRounds: response.totalRounds,
        status: response.status,
        currentIndex: response.currentIndex,
        currentDeadlineMs: response.currentDeadlineMs,
        currentMedia: response.currentMedia,
        results: response.results,
        totalScore: response.totalScore,
        stats,
        statsState,
        statsUpdatedAtMs,
      }
      setSessionSync(nextSession)
      return nextSession
    },
    [setSessionSync, storage],
  )

  const submitRoundWithPersistence = useCallback(
    async (
      targetSession: DailySession,
      index: number,
      pin: DailyPoint | null,
      existingOp?: PendingOperation | null,
    ) => {
      const client = clientRef.current
      if (!client || submitLockRef.current) return
      const submission = Symbol()
      submitLockRef.current = submission
      setIsSubmitting(true)
      setRoundError(null)

      const opScope = {
        projectId: targetSession.projectId,
        uid: targetSession.uid,
        day: targetSession.day,
        revision: targetSession.revision,
        index,
      }

      const stillCurrent = () => {
        const active = sessionRef.current
        return (
          submitLockRef.current === submission &&
          active?.day === targetSession.day &&
          active.revision === targetSession.revision &&
          active.uid === targetSession.uid &&
          active.currentIndex === index
        )
      }

      const persisted: PendingOperation =
        existingOp ??
        loadPendingOperation(storage, opScope) ?? {
          ...opScope,
          operationId: createOperationId('sub'),
          pin,
          createdAtMs: Date.now() + targetSession.serverOffsetMs,
          attempts: 0,
        }

      // Persist operation ID and payload BEFORE calling the backend.
      savePendingOperation(storage, persisted)

      try {
        const response = await retryWithBackoff(
          (attempt) => {
            if (!stillCurrent()) throw new DOMException('Round changed', 'AbortError')
            savePendingOperation(storage, { ...persisted, attempts: attempt })
            return client.submitRound({
              day: persisted.day,
              revision: persisted.revision,
              index: persisted.index,
              operationId: persisted.operationId,
              pin: persisted.pin,
            })
          },
          { maxAttempts: 4, baseDelayMs: 350, maxDelayMs: 4_000 },
        )

        // Server receipt confirmed — clear pending op & pin.
        clearPendingOperation(storage, opScope)
        clearPendingPin(storage, opScope)

        if (!stillCurrent()) return
        const serverOffsetMs = response.serverTimeMs - Date.now()
        const isCompleted = response.status === 'completed'
        const statsUpdatedAtMs = response.stats
          ? response.serverTimeMs
          : targetSession.statsUpdatedAtMs

        if (isCompleted) {
          cacheStatsIfPresent(storage, {
            projectId: targetSession.projectId,
            day: response.day,
            revision: response.revision,
            stats: response.stats,
            fetchedAtMs: response.serverTimeMs,
            resetAtMs: response.resetAtMs,
          })
          savePersonalResults(storage, {
            projectId: targetSession.projectId,
            uid: targetSession.uid,
            day: response.day,
            revision: response.revision,
            status: response.status,
            totalRounds: targetSession.totalRounds,
            results: response.results,
            totalScore: response.totalScore,
            resetAtMs: response.resetAtMs,
            cachedAtMs: response.serverTimeMs,
          })
        }

        pendingNextMediaRef.current = response.nextMedia
        const updatedSession: DailySession = {
          ...targetSession,
          serverOffsetMs,
          resetAtMs: response.resetAtMs,
          status: response.status,
          currentIndex: response.nextIndex,
          currentDeadlineMs: null,
          currentMedia: response.nextMedia,
          results: response.results,
          totalScore: response.totalScore,
          stats: response.stats ?? (isCompleted ? null : targetSession.stats),
          statsState: response.stats
            ? 'ready'
            : isCompleted
              ? 'unavailable'
              : targetSession.statsState,
          statsUpdatedAtMs,
        }
        setSessionSync(updatedSession)
        setActiveDeadlineMs(null)
        setGuessPoint(persisted.pin)
        beginLockKeyRef.current = null
        timeoutSubmittedKeyRef.current = null

        const acceptedResult =
          response.result ?? response.results[response.results.length - 1] ?? null
        if (acceptedResult) {
          setRevealedResult(acceptedResult)
          setPhaseSync('revealed')
        } else if (isCompleted) {
          setPhaseSync('recap')
        } else {
          setPhaseSync('home')
        }

        syncChannelRef.current?.publish({
          type: isCompleted ? 'attempt_completed' : 'round_submitted',
          projectId: targetSession.projectId,
          uid: targetSession.uid,
          day: response.day,
          revision: response.revision,
          status: response.status,
        })
      } catch (error) {
        if (!stillCurrent()) return
        if (isReconcileError(error)) {
          clearPendingOperation(storage, opScope)
          clearPendingPin(storage, opScope)
          // Keep the timeout latched until the server has actually reconciled.
          try {
            const fresh = await client.getDaily({ forceRefresh: true })
            const identity = identityRef.current ?? (await client.getIdentity())
            if (!stillCurrent()) return
            timeoutSubmittedKeyRef.current = null
            startLockRef.current = false
            const reconciled = applyDailyResponse(client, identity, fresh)
            setActiveDeadlineMs(null)
            if (reconciled.status === 'completed') {
              setPhaseSync('recap')
            } else {
              setPhaseSync('home')
              setLoadError(
                errorMessageOf(
                  error,
                  'Your daily session updated. Please continue from here.',
                ),
              )
            }
          } catch (reconcileError) {
            if (!stillCurrent()) return
            setRoundError({
              code: 'asset_load',
              message: errorMessageOf(
                reconcileError,
                'Connection interrupted while syncing your round. Retry to continue.',
              ),
              retryable: true,
            })
          }
        } else {
          // Keep current media & pin visible during transient failure!
          setRoundError({
            code: 'asset_load',
            message: errorMessageOf(
              error,
              'Could not submit your guess yet. Your pin is saved — retry when connected.',
            ),
            retryable: true,
          })
        }
      } finally {
        if (submitLockRef.current === submission) {
          pendingSubmitActiveRef.current = false
          submitLockRef.current = null
          setIsSubmitting(false)
        }
      }
    },
    [applyDailyResponse, setPhaseSync, setSessionSync, storage],
  )

  const enterRound = useCallback(
    (targetSession: DailySession) => {
      if (!targetSession.currentMedia) {
        setPhaseSync('home')
        setLoadError('Today’s round media is unavailable. Please retry.')
        return
      }
      const nextIndex = targetSession.currentIndex
      const scope = {
        projectId: targetSession.projectId,
        uid: targetSession.uid,
        day: targetSession.day,
        revision: targetSession.revision,
        index: nextIndex,
      }
      const restoredPin = loadPendingPin(storage, scope)
      const pendingOp = loadPendingOperation(storage, scope)

      // Set before state updates so beginRound effect never races a pendingOp retry.
      pendingSubmitActiveRef.current = Boolean(pendingOp)

      setActiveIndex(nextIndex)
      setActiveMedia(targetSession.currentMedia)
      setActiveDeadlineMs(targetSession.currentDeadlineMs)
      setGuessPoint(pendingOp ? pendingOp.pin : (restoredPin?.pin ?? null))
      setRevealedResult(null)
      setMapReadyToken(null)
      setSceneReadyToken(null)
      setMapExpanded(false)
      resetRoundUiState()
      beginLockKeyRef.current = null
      timeoutSubmittedKeyRef.current = null
      setRoundToken((token) => token + 1)
      setPhaseSync('loading')

      if (pendingOp) {
        void submitRoundWithPersistence(
          targetSession,
          nextIndex,
          pendingOp.pin,
          pendingOp,
        )
      }
    },
    [resetRoundUiState, setPhaseSync, storage, submitRoundWithPersistence],
  )

  const loadDailyState = useCallback(
    async (options?: {
      bypassStatsCache?: boolean
      forceRefresh?: boolean
      keepCurrentPhase?: boolean
      initialBoot?: boolean
    }) => {
      const generation = ++loadGenerationRef.current
      if (!options?.initialBoot) {
        setLoadError(null)
        if (!options?.keepCurrentPhase) {
          setBooting(true)
        }
      }
      try {
        let client = clientRef.current
        if (!client) {
          client = await loadDailyClient(catalog, {
            distanceMeters: leafletDistanceMeters,
          })
          clientRef.current = client
        }
        const identity = identityRef.current ?? (await client.getIdentity())
        identityRef.current = identity

        const response = await retryWithBackoff(
          () =>
            client.getDaily({
              bypassStatsCache: options?.bypassStatsCache,
              forceRefresh: options?.forceRefresh,
            }),
          { maxAttempts: 2, baseDelayMs: 300, maxDelayMs: 1_500 },
        )
        if (generation !== loadGenerationRef.current) return
        const previousSession = sessionRef.current
        if (previousSession && response.day < previousSession.day) return
        if (
          previousSession?.day === response.day &&
          previousSession.revision === response.revision &&
          response.currentIndex < previousSession.currentIndex
        ) return
        const nextSession = applyDailyResponse(client, identity, response, {
          preserveStats: true,
        })

        // Reset active round UI if cross-tab sync or Pacific midnight invalidated it.
        if (shouldResetActiveRoundOnSync(previousSession, nextSession)) {
          const dayChanged =
            previousSession !== null && previousSession.day !== nextSession.day
          pendingNextMediaRef.current = null
          pendingSubmitActiveRef.current = false
          submitLockRef.current = null
          setIsSubmitting(false)
          beginLockKeyRef.current = null
          beginReconcileAttemptsRef.current.clear()
          timeoutSubmittedKeyRef.current = null
          setActiveIndex(nextSession.currentIndex)
          setActiveMedia(null)
          setActiveDeadlineMs(null)
          setGuessPoint(null)
          setRevealedResult(null)
          setMapReadyToken(null)
          setSceneReadyToken(null)
          setMapExpanded(false)
          resetRoundUiState()

          if (nextSession.status === 'completed' && !dayChanged) {
            setPhaseSync('recap')
          } else {
            setPhaseSync('home')
          }
          return
        }

        // If a refresh happened while there's a pending submission, resume straight into retrying it.
        const pendingOp =
          nextSession.status === 'in_progress'
            ? loadPendingOperation(storage, {
                projectId: nextSession.projectId,
                uid: nextSession.uid,
                day: nextSession.day,
                revision: nextSession.revision,
                index: nextSession.currentIndex,
              })
            : null

        if (pendingOp && !options?.keepCurrentPhase) {
          enterRound(nextSession)
        } else if (nextSession.status === 'completed' && options?.keepCurrentPhase) {
          setPhaseSync('recap')
        }
      } catch (error) {
        if (generation !== loadGenerationRef.current) return
        const message = errorMessageOf(
          error,
          'Unable to load today’s daily challenge. Please retry.',
        )
        if (sessionRef.current?.status === 'completed') {
          setSessionSync({
            ...sessionRef.current,
            statsState: 'unavailable',
          })
        } else {
          setLoadError(message)
        }
      } finally {
        if (generation === loadGenerationRef.current) {
          setBooting(false)
          startLockRef.current = false
        }
      }
    },
    [
      applyDailyResponse,
      catalog,
      enterRound,
      resetRoundUiState,
      setPhaseSync,
      setSessionSync,
      storage,
    ],
  )

  // Initial load on mount.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDailyState({ initialBoot: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadDailyState])

  // Start server timer (beginRound) strictly after both scene and map report ready.
  useEffect(() => {
    if (!session) return
    const client = clientRef.current
    if (!client) return

    const lockKey = `${session.day}:${session.revision}:${activeIndex}:${roundToken}`
    if (
      !canStartBeginRound({
        phase,
        roundToken,
        mapReadyToken,
        sceneReadyToken,
        lockKey,
        activeLockKey: beginLockKeyRef.current,
        submitInFlight: submitLockRef.current !== null,
        pendingSubmitActive: pendingSubmitActiveRef.current,
      })
    ) {
      return
    }

    beginLockKeyRef.current = lockKey
    beginGenerationRef.current += 1
    const generation = beginGenerationRef.current

    let cancelled = false
    const startTimer = async () => {
      try {
        const response = await retryWithBackoff(
          () =>
            client.beginRound({
              day: session.day,
              revision: session.revision,
              index: activeIndex,
            }),
          { maxAttempts: 3, baseDelayMs: 300, maxDelayMs: 2_000 },
        )
        if (cancelled || generation !== beginGenerationRef.current) return

        const serverOffsetMs = response.serverTimeMs - Date.now()
        const updatedSession: DailySession = {
          ...session,
          serverOffsetMs,
          resetAtMs: response.resetAtMs,
          status: response.status,
          currentIndex: response.index,
          currentDeadlineMs: response.deadlineMs,
          currentMedia: response.media ?? session.currentMedia,
          results: response.results,
          totalScore: response.totalScore,
          stats: response.stats ?? session.stats,
          statsState: response.stats ? 'ready' : session.statsState,
        }
        setSessionSync(updatedSession)

        if (response.status === 'completed') {
          setPhaseSync('recap')
          return
        }
        if (response.status === 'expired') {
          setPhaseSync('home')
          return
        }

        setActiveDeadlineMs(response.deadlineMs)
        setNowMs(Date.now())
        setRoundError(null)
        beginReconcileAttemptsRef.current.delete(
          `${session.day}:${session.revision}:${activeIndex}`,
        )
        setPhaseSync('guessing')
      } catch (error) {
        if (cancelled || generation !== beginGenerationRef.current) return
        beginLockKeyRef.current = null
        if (isReconcileError(error)) {
          const reconcileKey = `${session.day}:${session.revision}:${activeIndex}`
          const attempts =
            beginReconcileAttemptsRef.current.get(reconcileKey) ?? 0
          if (attempts < 1) {
            beginReconcileAttemptsRef.current.set(reconcileKey, attempts + 1)
            void loadDailyState({ forceRefresh: true })
            return
          }
        }
        setPhaseSync('error')
        setRoundError({
          code: 'timeout_load',
          message: errorMessageOf(
            error,
            'Could not start the round timer. Check your connection and retry.',
          ),
          retryable: true,
        })
      }
    }

    void startTimer()
    return () => {
      cancelled = true
      if (beginLockKeyRef.current === lockKey && phaseRef.current === 'loading') {
        beginLockKeyRef.current = null
      }
    }
  }, [
    activeIndex,
    loadDailyState,
    mapReadyToken,
    phase,
    roundToken,
    sceneReadyToken,
    session,
    setPhaseSync,
    setSessionSync,
  ])

  // Drive countdown ticks while a round deadline is active.
  useEffect(() => {
    if (phase !== 'guessing' || activeDeadlineMs === null || !session) return

    const roundKey = `${session.day}:${session.revision}:${activeIndex}`
    const tick = () => {
      const localNow = Date.now()
      setNowMs(localNow)
      const serverNow = localNow + session.serverOffsetMs
      if (
        serverNow >= activeDeadlineMs &&
        !submitLockRef.current &&
        timeoutSubmittedKeyRef.current !== roundKey
      ) {
        timeoutSubmittedKeyRef.current = roundKey
        setFrozenRemainingSeconds(0)
        void submitRoundWithPersistence(session, activeIndex, guessPoint)
      }
    }

    tick()
    const intervalId = window.setInterval(tick, 250)
    return () => window.clearInterval(intervalId)
  }, [
    activeDeadlineMs,
    activeIndex,
    guessPoint,
    phase,
    session,
    submitRoundWithPersistence,
  ])

  // Reconcile immediately at Pacific midnight cutoff.
  useEffect(() => {
    if (!session) return
    const delayMs =
      session.resetAtMs - (Date.now() + session.serverOffsetMs) + 250
    if (delayMs > MAX_TIMEOUT_MS) return
    if (delayMs <= 0) {
      if (midnightReloadedDayRef.current !== session.day) {
        midnightReloadedDayRef.current = session.day
        void loadDailyState({ bypassStatsCache: true, forceRefresh: true })
      }
      return
    }
    const timer = window.setTimeout(() => {
      midnightReloadedDayRef.current = session.day
      void loadDailyState({ bypassStatsCache: true, forceRefresh: true })
    }, delayMs)
    return () => window.clearTimeout(timer)
  }, [loadDailyState, session])

  // Immediately enforce expiry / reconcile when returning to tab or coming back online.
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') return
      const localNow = Date.now()
      setNowMs(localNow)
      const current = sessionRef.current
      if (!current) return
      const serverNow = localNow + current.serverOffsetMs
      if (serverNow >= current.resetAtMs) {
        void loadDailyState({ bypassStatsCache: true, forceRefresh: true })
        return
      }
      const roundKey = `${current.day}:${current.revision}:${activeIndex}`
      if (
        phase === 'guessing' &&
        activeDeadlineMs !== null &&
        serverNow >= activeDeadlineMs &&
        !submitLockRef.current &&
        timeoutSubmittedKeyRef.current !== roundKey
      ) {
        timeoutSubmittedKeyRef.current = roundKey
        setFrozenRemainingSeconds(0)
        void submitRoundWithPersistence(current, activeIndex, guessPoint)
      }
    }

    const handleOnline = () => {
      const current = sessionRef.current
      if (!current) {
        void loadDailyState({ forceRefresh: true })
        return
      }
      const pendingOp = loadPendingOperation(storage, {
        projectId: current.projectId,
        uid: current.uid,
        day: current.day,
        revision: current.revision,
        index: activeIndex,
      })
      if (pendingOp && phase !== 'recap') {
        void submitRoundWithPersistence(
          current,
          activeIndex,
          pendingOp.pin,
          pendingOp,
        )
      } else if (loadError || phase === 'error') {
        void loadDailyState({ forceRefresh: true })
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    window.addEventListener('focus', handleVisibilityOrFocus)
    window.addEventListener('online', handleOnline)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
      window.removeEventListener('focus', handleVisibilityOrFocus)
      window.removeEventListener('online', handleOnline)
    }
  }, [
    activeDeadlineMs,
    activeIndex,
    guessPoint,
    loadDailyState,
    loadError,
    phase,
    storage,
    submitRoundWithPersistence,
  ])

  // Cross-tab completion and submission synchronization.
  useEffect(() => {
    const channel = createDailySyncChannel()
    syncChannelRef.current = channel
    const unsubscribe = channel.subscribe((message) => {
      const current = sessionRef.current
      if (!current) return
      if (
        message.projectId !== current.projectId ||
        message.uid !== current.uid ||
        message.day !== current.day
      ) {
        return
      }
      if (
        message.type === 'attempt_completed' ||
        message.type === 'round_submitted'
      ) {
        void loadDailyState({
          forceRefresh: true,
          bypassStatsCache: message.type === 'attempt_completed',
          keepCurrentPhase: message.type === 'attempt_completed',
        })
      }
    })
    return () => {
      unsubscribe()
      channel.close()
      syncChannelRef.current = null
    }
  }, [loadDailyState])

  // Guard hanging initial loads with headroom above WalkViewer's own fallback timer.
  useEffect(() => {
    if (phase !== 'loading') return
    const activeToken = roundToken
    const timeoutId = window.setTimeout(() => {
      setPhase((prev) => {
        if (prev === 'loading') {
          phaseRef.current = 'error'
          return 'error'
        }
        return prev
      })
      setRoundError({
        code: 'timeout_load',
        message:
          'This round took too long to load. Check your connection and retry.',
        retryable: true,
      })
      void activeToken
    }, LOAD_TIMEOUT_MS + 4_000)
    return () => window.clearTimeout(timeoutId)
  }, [phase, roundToken])

  const handleStart = useCallback(() => {
    if (!session || startLockRef.current || booting) return
    if (session.status === 'completed') {
      setPhaseSync('recap')
      return
    }
    if (session.status === 'expired') {
      if (session.results.length > 0) setPhaseSync('recap')
      return
    }
    startLockRef.current = true
    enterRound(session)
  }, [booting, enterRound, session, setPhaseSync])

  const handleMapReady = useCallback((token: number) => {
    setMapReadyToken((prev) => (prev === token ? prev : token))
  }, [])

  const handleSceneReady = useCallback((token: number) => {
    setSceneReadyToken((prev) => (prev === token ? prev : token))
  }, [])

  const handleResourceError = useCallback(
    (_token: number, error: AppError) => {
      setRoundError(error)
      if (phase === 'loading') {
        setPhaseSync('error')
      }
    },
    [phase, setPhaseSync],
  )

  const handlePinChange = useCallback(
    (point: Point) => {
      if (phase !== 'guessing' || !session || isSubmitting) return
      setPinFeedback(null)
      setGuessPoint(point)
      savePendingPin(storage, {
        projectId: session.projectId,
        uid: session.uid,
        day: session.day,
        revision: session.revision,
        index: activeIndex,
        pin: point,
        updatedAtMs: Date.now() + session.serverOffsetMs,
      })
    },
    [activeIndex, isSubmitting, phase, session, storage],
  )

  const handlePinRejected = useCallback((message: string) => {
    setPinFeedback(message)
  }, [])

  const handleSubmit = useCallback(() => {
    if (phase !== 'guessing' || !session || guessPoint === null) return
    const localNow = Date.now()
    setNowMs(localNow)
    setFrozenRemainingSeconds(
      computeRemainingSeconds(
        activeDeadlineMs,
        localNow + session.serverOffsetMs,
      ),
    )
    void submitRoundWithPersistence(session, activeIndex, guessPoint)
  }, [
    activeDeadlineMs,
    activeIndex,
    guessPoint,
    phase,
    session,
    submitRoundWithPersistence,
  ])

  const handleRetry = useCallback(() => {
    if (!session) {
      void loadDailyState({ forceRefresh: true })
      return
    }
    const pendingOp = loadPendingOperation(storage, {
      projectId: session.projectId,
      uid: session.uid,
      day: session.day,
      revision: session.revision,
      index: activeIndex,
    })
    if (pendingOp) {
      void submitRoundWithPersistence(
        session,
        activeIndex,
        pendingOp.pin,
        pendingOp,
      )
      return
    }
    if (activeDeadlineMs === null) {
      beginLockKeyRef.current = null
      beginReconcileAttemptsRef.current.delete(
        `${session.day}:${session.revision}:${activeIndex}`,
      )
      resetRoundUiState()
      setMapReadyToken(null)
      setSceneReadyToken(null)
      setRoundToken((t) => t + 1)
      setPhaseSync('loading')
      return
    }
    timeoutSubmittedKeyRef.current = null
    setRoundError(null)
    void loadDailyState({ forceRefresh: true })
  }, [
    activeDeadlineMs,
    activeIndex,
    loadDailyState,
    resetRoundUiState,
    session,
    setPhaseSync,
    storage,
    submitRoundWithPersistence,
  ])

  const handleAdvance = useCallback(() => {
    if (!session) return
    const isLast =
      session.status === 'completed' ||
      session.results.length >= session.totalRounds
    if (isLast) {
      setPhaseSync('recap')
      return
    }
    const nextMedia = pendingNextMediaRef.current ?? session.currentMedia
    if (!nextMedia) {
      void loadDailyState({ forceRefresh: true })
      return
    }
    enterRound({
      ...session,
      currentMedia: nextMedia,
    })
  }, [enterRound, loadDailyState, session, setPhaseSync])

  const handleRetryStats = useCallback(async () => {
    const current = sessionRef.current
    const client = clientRef.current
    if (!current || !client) return
    setSessionSync({ ...current, statsState: 'loading' })
    try {
      const response = await client.getDaily({ bypassStatsCache: true })
      const identity = identityRef.current ?? (await client.getIdentity())
      if (sessionRef.current?.day !== current.day || sessionRef.current.revision !== current.revision) return
      if (response.day !== current.day || response.revision !== current.revision) {
        await loadDailyState({ forceRefresh: true })
        return
      }
      applyDailyResponse(client, identity, response, {
        preserveStats: true,
        statsStateOverride: response.stats ? 'ready' : 'unavailable',
      })
    } catch {
      const latest = sessionRef.current
      if (latest?.day === current.day && latest.revision === current.revision) {
        setSessionSync({ ...latest, statsState: 'unavailable' })
      }
    }
  }, [applyDailyResponse, loadDailyState, setSessionSync])

  const handleResetView = useCallback(() => {
    setResetSignal((count) => count + 1)
  }, [])

  const effectiveMapExpanded =
    phase === 'revealed' ? !revealCollapsedByUser : mapExpanded
  const mapVisible = phase === 'revealed' ? effectiveMapExpanded : !mapHidden
  const splitView = phase !== 'revealed' && mapVisible && !effectiveMapExpanded

  const handleToggleMapExpanded = useCallback(
    (expanded?: boolean) => {
      if (phase === 'revealed') {
        setRevealCollapsedByUser((prev) =>
          typeof expanded === 'boolean' ? !expanded : !prev,
        )
        return
      }
      setMapExpanded((prev) => (typeof expanded === 'boolean' ? expanded : !prev))
    },
    [phase],
  )

  const coverImageUrl =
    __BUILD_PROFILE__ === 'fixture'
      ? (catalog?.assets[catalog.homepageCoverAssetId]?.url ?? '')
      : (__RELEASE_COVER__?.url ?? '')
  const coverImageAlt =
    __BUILD_PROFILE__ === 'fixture'
      ? (catalog?.assets[catalog.homepageCoverAssetId]?.alt ?? 'UC Davis campus')
      : (__RELEASE_COVER__?.alt ?? 'UC Davis campus')
  const coverCredit =
    __BUILD_PROFILE__ === 'fixture'
      ? catalog?.assets[catalog.homepageCoverAssetId]?.credit
      : (__RELEASE_COVER__?.credit as unknown as Credit | undefined)
  const totalRounds = session?.totalRounds ?? DAILY_ROUND_COUNT
  const maxScore = totalRounds * MAX_ROUND_POINTS
  const bounds = session?.bounds ?? catalog?.bounds ?? DEFAULT_DAILY_BOUNDS

  const viewerRound = useMemo(
    () => (activeMedia ? toSafeViewerRound(activeMedia) : null),
    [activeMedia],
  )
  const viewerAssets = useMemo(
    () => (activeMedia ? toViewerAssets(activeMedia) : {}),
    [activeMedia],
  )

  const photosByRound = useMemo(
    () =>
      session
        ? buildPhotosByRound(session.results, catalog?.assets)
        : {},
    [catalog?.assets, session],
  )
  const credits = useMemo(
    () => (session ? buildCredits(session.results) : []),
    [session],
  )

  if (catalogResult !== null && !catalogResult.ok && !session) {
    const firstIssue =
      catalogResult.issues[0]?.message ?? 'Catalog validation failed.'
    return (
      <Home
        coverImageUrl=""
        coverImageAlt=""
        roundCount={DAILY_ROUND_COUNT}
        roundDurationSeconds={DAILY_ROUND_DURATION_SECONDS}
        onStart={() => {}}
        loadError={firstIssue}
        onRetry={() => window.location.reload()}
      />
    )
  }

  if (phase === 'home') {
    const serverTimeMs = session
      ? nowMs + session.serverOffsetMs
      : null
    return (
      <Home
        coverCredit={coverCredit}
        coverImageUrl={coverImageUrl}
        coverImageAlt={coverImageAlt}
        roundCount={totalRounds}
        roundDurationSeconds={DAILY_ROUND_DURATION_SECONDS}
        onStart={handleStart}
        loadError={loadError}
        onRetry={() => void loadDailyState({ forceRefresh: true })}
        dailyStatus={session?.status}
        dailyDay={session?.day ?? null}
        resetAtMs={session?.resetAtMs ?? null}
        serverTimeMs={serverTimeMs}
        isBusy={booting}
        completedRounds={session?.results.length ?? 0}
        totalScore={session?.totalScore ?? null}
        maxScore={maxScore}
      />
    )
  }

  if (phase === 'recap' && session) {
    return (
      <Recap
        bounds={bounds}
        photosByRound={photosByRound}
        results={session.results.map(toRoundResult)}
        totalScore={session.totalScore}
        maxScore={maxScore}
        credits={credits}
        stats={session.stats}
        statsState={session.statsState}
        statsUpdatedAtMs={session.statsUpdatedAtMs}
        resetAtMs={session.resetAtMs}
        day={session.day}
        onRetryStats={() => void handleRetryStats()}
      />
    )
  }

  const serverNowMs = session ? nowMs + session.serverOffsetMs : nowMs
  const liveRemainingSeconds =
    phase === 'guessing'
      ? computeRemainingSeconds(activeDeadlineMs, serverNowMs)
      : null

  const currentResult =
    phase === 'revealed' && revealedResult ? toRoundResult(revealedResult) : null

  const remainingSeconds =
    phase === 'guessing'
      ? liveRemainingSeconds
      : phase === 'revealed'
        ? currentResult && currentResult.reason !== 'manual'
          ? 0
          : frozenRemainingSeconds
        : null

  const revealPhoto =
    revealedResult && phase === 'revealed'
      ? photosByRound[revealedResult.roundId]
      : undefined

  const canSubmit =
    phase === 'guessing' &&
    guessPoint !== null &&
    !isSubmitting &&
    roundError === null

  const isLastRound =
    session !== null &&
    (session.status === 'completed' ||
      session.results.length >= session.totalRounds)

  const revealLiveAnnouncement = currentResult
    ? currentResult.reason === 'timeout_no_pin' ||
      currentResult.distanceMeters === null
      ? `Round ${currentResult.roundNumber} complete. Time is up. No guess submitted. 0 of 1,000 points. Started at ${currentResult.label}.`
      : currentResult.reason === 'timeout_with_pin'
        ? `Round ${currentResult.roundNumber} complete. Time is up. Submitted last pin. ${currentResult.distanceMeters.toLocaleString('en-US')} meters away. ${currentResult.points.toLocaleString('en-US')} of 1,000 points. Started at ${currentResult.label}.`
        : `Round ${currentResult.roundNumber} complete. ${currentResult.distanceMeters.toLocaleString('en-US')} meters away. ${currentResult.points.toLocaleString('en-US')} of 1,000 points. Started at ${currentResult.label}.`
    : ''

  return (
    <main className="app-shell" aria-label="AggieGuessr round">
      <div
        className="game-stage"
        data-phase={phase}
        data-split={splitView}
        data-expanded={effectiveMapExpanded ? 'true' : 'false'}
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {revealLiveAnnouncement}
        </div>
        <div className="scene-layer" inert={effectiveMapExpanded}>
          {viewerRound && (
            <SceneViewer
              round={viewerRound}
              assets={viewerAssets}
              roundToken={roundToken}
              phase={phase}
              resetSignal={resetSignal}
              onReady={handleSceneReady}
              onError={handleResourceError}
              onStatusChange={setSceneStatus}
            />
          )}
          <div className="scene-scrim scene-scrim--top" aria-hidden="true" />
          <div className="scene-scrim scene-scrim--bottom" aria-hidden="true" />
        </div>

        <section
          className="map-dock"
          id="round-campus-map"
          data-expanded={effectiveMapExpanded}
          data-split={splitView}
          data-phase={phase}
          data-hidden={!mapVisible}
          inert={!mapVisible}
          aria-label="Campus map"
        >
          <div className="map-dock__frame">
            <CampusMap
              bounds={bounds}
              phase={phase}
              roundToken={roundToken}
              expanded={effectiveMapExpanded}
              onToggleExpanded={handleToggleMapExpanded}
              guessPoint={guessPoint}
              revealResult={phase === 'revealed' ? currentResult : null}
              onPinChange={handlePinChange}
              onPinRejected={handlePinRejected}
              onReady={handleMapReady}
              onError={handleResourceError}
              expandButtonRef={expandButtonRef}
            />
          </div>
        </section>

        <GameHud
          roundNumber={
            phase === 'revealed' && currentResult
              ? currentResult.roundNumber
              : activeIndex + 1
          }
          totalRounds={totalRounds}
          remainingSeconds={remainingSeconds}
          isWarning={isWarningTime(remainingSeconds)}
          isCritical={isCriticalTime(remainingSeconds)}
          phase={phase}
          isWalk={activeMedia?.round.kind === 'walk'}
          isFallback={sceneStatus.isFallback}
          canResetScene={sceneStatus.canReset}
          hasPin={guessPoint !== null}
          mapExpanded={effectiveMapExpanded}
          mapVisible={mapVisible}
          onHideMap={() => {
            setMapHidden(true)
            requestAnimationFrame(() => expandButtonRef.current?.focus())
          }}
          canSubmit={canSubmit}
          fallbackMessage={sceneStatus.fallbackMessage}
          stepError={sceneStatus.stepError}
          pinFeedback={pinFeedback}
          error={roundError}
          onSubmit={handleSubmit}
          onResetView={handleResetView}
          onToggleMapExpanded={() => {
            if (phase !== 'revealed' && mapHidden) setMapHidden(false)
            else handleToggleMapExpanded()
          }}
          onRetry={handleRetry}
          expandButtonRef={expandButtonRef}
        />

        {phase === 'revealed' && currentResult && (
          <RevealPanel
            result={currentResult}
            isLastRound={isLastRound}
            onAdvance={handleAdvance}
            photo={revealPhoto}
          />
        )}
      </div>
    </main>
  )
}
