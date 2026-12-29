import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import {
  LOAD_TIMEOUT_MS,
  ROUND_DURATION_SECONDS,
  type AppError,
  type CreditEntry,
  type Point,
  type SceneStatus,
} from './contracts'
import { loadCatalog } from './content/loader'
import {
  computeRemainingSeconds,
  computeTotalScore,
  createInitialGameState,
  drawRoundOrder,
  gameReducer,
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

export function App() {
  const catalogResult = useMemo(() => loadCatalog(__BUILD_PROFILE__), [])
  const catalog = catalogResult.ok ? catalogResult.catalog : null

  const roundsById = useMemo(() => {
    const record: Record<string, NonNullable<typeof catalog>['rounds'][number]> =
      {}
    if (catalog) {
      for (const round of catalog.rounds) {
        record[round.id] = round
      }
    }
    return record
  }, [catalog])

  const [state, rawDispatch] = useReducer(
    (current: ReturnType<typeof createInitialGameState>, action: Parameters<typeof gameReducer>[1]) =>
      gameReducer(current, action, {
        distanceMeters: leafletDistanceMeters,
        roundsById,
      }),
    undefined,
    createInitialGameState,
  )

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [frozenRemainingSeconds, setFrozenRemainingSeconds] = useState<
    number | null
  >(null)
  const [mapHidden, setMapHidden] = useState(false)
  const [mapExpanded, setMapExpanded] = useState(false)
  const [revealCollapsedByUser, setRevealCollapsedByUser] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)
  const [sceneStatus, setSceneStatus] = useState<SceneStatus>(DEFAULT_SCENE_STATUS)
  const [pinFeedback, setPinFeedback] = useState<string | null>(null)
  const expandButtonRef = useRef<HTMLButtonElement | null>(null)
  const startLockRef = useRef(false)

  const currentRoundId = state.roundOrder[state.currentIndex] ?? null
  const currentRound = currentRoundId ? (roundsById[currentRoundId] ?? null) : null
  const currentResult =
    state.phase === 'revealed'
      ? (state.results.find((entry) => entry.roundId === currentRoundId) ?? null)
      : null

  // Release the double-click start guard once leaving home.
  useEffect(() => {
    if (state.phase !== 'home') {
      startLockRef.current = false
    }
  }, [state.phase])

  // Drive countdown ticks while a round deadline is active.
  useEffect(() => {
    if (state.deadlineMs === null) return

    const tick = () => {
      const now = Date.now()
      setNowMs(now)
      rawDispatch({ type: 'TICK', now })
    }

    tick()
    const intervalId = window.setInterval(tick, 250)
    return () => window.clearInterval(intervalId)
  }, [state.deadlineMs, state.roundToken])

  // Immediately enforce expiry when returning from a throttled/hidden tab.
  useEffect(() => {
    const handleVisibilityChange = () => {
      const now = Date.now()
      setNowMs(now)
      rawDispatch({ type: 'VISIBILITY_CHANGE', now })
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () =>
      document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  // Guard hanging initial loads with headroom above WalkViewer's own fallback timer.
  useEffect(() => {
    if (state.phase !== 'loading') return
    const activeToken = state.roundToken
    const timeoutId = window.setTimeout(() => {
      rawDispatch({
        type: 'RESOURCE_ERROR',
        roundToken: activeToken,
        now: Date.now(),
        error: {
          code: 'timeout_load',
          message:
            'This round took too long to load. Check your connection and retry.',
          retryable: true,
        },
      })
    }, LOAD_TIMEOUT_MS + 4_000)
    return () => window.clearTimeout(timeoutId)
  }, [state.phase, state.roundToken])

  const resetRoundUiState = useCallback(() => {
    setMapHidden(false)
    setPinFeedback(null)
    setSceneStatus(DEFAULT_SCENE_STATUS)
    setFrozenRemainingSeconds(null)
    setRevealCollapsedByUser(false)
  }, [])

  const handleStart = useCallback(() => {
    if (!catalog || startLockRef.current) return
    startLockRef.current = true
    const order = drawRoundOrder(catalog.rounds, catalog.profile)
    const now = Date.now()
    setNowMs(now)
    setMapExpanded(false)
    resetRoundUiState()
    rawDispatch({ type: 'START_GAME', roundOrder: order, now })
  }, [catalog, resetRoundUiState])

  const handleReplay = useCallback(() => {
    if (!catalog) return
    const order = drawRoundOrder(catalog.rounds, catalog.profile)
    const now = Date.now()
    setNowMs(now)
    setMapExpanded(false)
    resetRoundUiState()
    rawDispatch({ type: 'REPLAY', roundOrder: order, now })
  }, [catalog, resetRoundUiState])

  const handleMapReady = useCallback((roundToken: number) => {
    const now = Date.now()
    setNowMs(now)
    rawDispatch({ type: 'MAP_READY', roundToken, now })
  }, [])

  const handleSceneReady = useCallback((roundToken: number) => {
    const now = Date.now()
    setNowMs(now)
    rawDispatch({ type: 'SCENE_READY', roundToken, now })
  }, [])

  const handleResourceError = useCallback((roundToken: number, error: AppError) => {
    const now = Date.now()
    setNowMs(now)
    rawDispatch({ type: 'RESOURCE_ERROR', roundToken, error, now })
  }, [])

  const handlePinChange = useCallback(
    (point: Point) => {
      setPinFeedback(null)
      const now = Date.now()
      setNowMs(now)
      rawDispatch({
        type: 'PLACE_PIN',
        roundToken: state.roundToken,
        point,
        now,
      })
    },
    [state.roundToken],
  )

  const handlePinRejected = useCallback((message: string) => {
    setPinFeedback(message)
  }, [])

  const handleSubmit = useCallback(() => {
    const now = Date.now()
    setNowMs(now)
    setFrozenRemainingSeconds(computeRemainingSeconds(state.deadlineMs, now))
    rawDispatch({ type: 'SUBMIT_GUESS', roundToken: state.roundToken, now })
  }, [state.deadlineMs, state.roundToken])

  const handleRetry = useCallback(() => {
    const now = Date.now()
    setNowMs(now)
    if (state.deadlineMs === null) {
      resetRoundUiState()
    }
    rawDispatch({ type: 'RETRY_ROUND', roundToken: state.roundToken, now })
  }, [resetRoundUiState, state.deadlineMs, state.roundToken])

  const handleAdvance = useCallback(() => {
    const now = Date.now()
    setNowMs(now)
    const isLastRound = state.currentIndex + 1 >= state.roundOrder.length
    if (isLastRound) {
      rawDispatch({ type: 'SEE_RESULTS', now })
    } else {
      setMapExpanded(false)
      resetRoundUiState()
      rawDispatch({ type: 'NEXT_ROUND', now })
    }
  }, [resetRoundUiState, state.currentIndex, state.roundOrder.length])

  const handleResetView = useCallback(() => {
    setResetSignal((count) => count + 1)
  }, [])

  const effectiveMapExpanded =
    state.phase === 'revealed' ? !revealCollapsedByUser : mapExpanded

  const mapVisible = state.phase === 'revealed' ? effectiveMapExpanded : !mapHidden
  const splitView = state.phase !== 'revealed' && mapVisible && !effectiveMapExpanded

  const handleToggleMapExpanded = useCallback(
    (expanded?: boolean) => {
      if (state.phase === 'revealed') {
        setRevealCollapsedByUser((prev) =>
          typeof expanded === 'boolean' ? !expanded : !prev,
        )
        return
      }
      setMapExpanded((prev) => (typeof expanded === 'boolean' ? expanded : !prev))
    },
    [state.phase],
  )

  const credits: CreditEntry[] = useMemo(() => {
    if (!catalog) return []
    const entries: CreditEntry[] = []
    for (const result of state.results) {
      const round = roundsById[result.roundId]
      if (!round) continue
      const assetIds =
        round.kind === 'photo'
          ? [round.assetId]
          : [round.fallbackAssetId, ...round.nodes.map((n) => n.sphereAssetId)]
      for (const assetId of new Set(assetIds)) {
        const asset = catalog.assets[assetId]
        if (asset) {
          entries.push({
            id: asset.id,
            roundId: result.roundId,
            label: `${round.label} (Round ${result.roundNumber})`,
            credit: asset.credit,
          })
        }
      }
    }
    return entries
  }, [catalog, roundsById, state.results])

  if (!catalogResult.ok || !catalog) {
    const firstIssue = !catalogResult.ok
      ? `${catalogResult.issues[0]?.message ?? 'Catalog validation failed.'}`
      : 'Unable to load the campus catalog.'
    return (
      <Home
        coverImageUrl=""
        coverImageAlt=""
        roundCount={5}
        roundDurationSeconds={ROUND_DURATION_SECONDS}
        onStart={() => {}}
        loadError={firstIssue}
        onRetry={() => window.location.reload()}
      />
    )
  }

  const coverAsset = catalog.assets[catalog.homepageCoverAssetId]
  const expectedRoundCount =
    catalog.profile === 'release' ? 5 : Math.min(5, catalog.rounds.length)

  if (state.phase === 'home') {
    return (
      <Home
        coverCredit={coverAsset?.credit}
        coverImageUrl={coverAsset?.url ?? ''}
        coverImageAlt={coverAsset?.alt ?? 'UC Davis campus'}
        roundCount={expectedRoundCount}
        roundDurationSeconds={ROUND_DURATION_SECONDS}
        onStart={handleStart}
      />
    )
  }

  if (state.phase === 'recap') {
    const totalScore = computeTotalScore(state.results)
    const maxScore = state.roundOrder.length * 1000
    return (
      <Recap
        bounds={catalog.bounds}
        photosByRound={Object.fromEntries(state.results.map(({ roundId }) => {
          const round = roundsById[roundId]
          const photoId = round.kind === 'photo' ? round.assetId : round.fallbackAssetId
          return [roundId, catalog.assets[photoId]]
        }))}
        results={state.results}
        totalScore={totalScore}
        maxScore={maxScore}
        credits={credits}
        onReplay={handleReplay}
      />
    )
  }

  const liveRemainingSeconds =
    state.phase === 'guessing'
      ? computeRemainingSeconds(state.deadlineMs, nowMs)
      : null

  const remainingSeconds =
    state.phase === 'guessing'
      ? liveRemainingSeconds
      : state.phase === 'revealed'
        ? currentResult && currentResult.reason !== 'manual'
          ? 0
          : frozenRemainingSeconds
        : null

  const revealPhoto =
    currentRound && state.phase === 'revealed'
      ? catalog.assets[
          currentRound.kind === 'photo'
            ? currentRound.assetId
            : currentRound.fallbackAssetId
        ]
      : undefined

  const canSubmit =
    state.phase === 'guessing' &&
    state.guessPoint !== null &&
    state.error === null

  const isLastRound = state.currentIndex + 1 >= state.roundOrder.length

  const revealResult =
    state.phase === 'revealed' && currentResult ? currentResult : null

  const revealLiveAnnouncement = revealResult
    ? revealResult.reason === 'timeout_no_pin' ||
      revealResult.distanceMeters === null
      ? `Round ${revealResult.roundNumber} complete. Time is up. No guess submitted. 0 of 1,000 points. Started at ${revealResult.label}.`
      : revealResult.reason === 'timeout_with_pin'
        ? `Round ${revealResult.roundNumber} complete. Time is up. Submitted last pin. ${revealResult.distanceMeters.toLocaleString('en-US')} meters away. ${revealResult.points.toLocaleString('en-US')} of 1,000 points. Started at ${revealResult.label}.`
        : `Round ${revealResult.roundNumber} complete. ${revealResult.distanceMeters.toLocaleString('en-US')} meters away. ${revealResult.points.toLocaleString('en-US')} of 1,000 points. Started at ${revealResult.label}.`
    : ''

  return (
    <main className="app-shell" aria-label="AggieGuessr round">
      <div
        className="game-stage"
        data-phase={state.phase}
        data-split={splitView}
        data-expanded={effectiveMapExpanded ? 'true' : 'false'}
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {revealLiveAnnouncement}
        </div>
        <div className="scene-layer" inert={effectiveMapExpanded}>
          {currentRound && (
            <SceneViewer
              round={currentRound}
              assets={catalog.assets}
              roundToken={state.roundToken}
              phase={state.phase}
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
          data-phase={state.phase}
          data-hidden={!mapVisible}
          inert={!mapVisible}
          aria-label="Campus map"
        >
          <div className="map-dock__frame">
            <CampusMap
              bounds={catalog.bounds}
              phase={state.phase}
              roundToken={state.roundToken}
              expanded={effectiveMapExpanded}
              onToggleExpanded={handleToggleMapExpanded}
              guessPoint={state.guessPoint}
              revealResult={revealResult}
              onPinChange={handlePinChange}
              onPinRejected={handlePinRejected}
              onReady={handleMapReady}
              onError={handleResourceError}
              expandButtonRef={expandButtonRef}
            />
          </div>
        </section>

        <GameHud
          roundNumber={state.currentIndex + 1}
          totalRounds={state.roundOrder.length}
          remainingSeconds={remainingSeconds}
          isWarning={isWarningTime(remainingSeconds)}
          isCritical={isCriticalTime(remainingSeconds)}
          phase={state.phase}
          isWalk={currentRound?.kind === 'walk'}
          isFallback={sceneStatus.isFallback}
          canResetScene={sceneStatus.canReset}
          hasPin={state.guessPoint !== null}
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
          error={state.error}
          onSubmit={handleSubmit}
          onResetView={handleResetView}
          onToggleMapExpanded={() => {
            if (state.phase !== 'revealed' && mapHidden) setMapHidden(false)
            else handleToggleMapExpanded()
          }}
          onRetry={handleRetry}
          expandButtonRef={expandButtonRef}
        />

        {state.phase === 'revealed' && currentResult && (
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
