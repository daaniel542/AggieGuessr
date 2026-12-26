import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LOAD_TIMEOUT_MS,
  type AppError,
  type Asset,
  type Phase,
  type SceneStatus,
  type WalkNode,
  type WalkRound,
} from '../contracts'
import { PhotoViewer } from './PhotoViewer'

const FALLBACK_MESSAGE = '360° unavailable. You can still guess from this photo.'
const STEP_ERROR_MESSAGE =
  'Could not load that view. Staying at your previous spot.'
const DEFAULT_HFOV = 100
const PANN_CAPTURED_KEYS: readonly number[] = [
  16, 17, 37, 38, 39, 40, 61, 65, 68, 83, 87, 107, 109, 173, 187, 189,
]

export interface WalkViewerProps {
  readonly round: WalkRound
  readonly assets: Readonly<Record<string, Asset>>
  readonly roundToken: number
  readonly phase: Phase
  readonly resetSignal: number
  readonly onReady: (roundToken: number) => void
  readonly onError: (roundToken: number, error: AppError) => void
  readonly onStatusChange?: (status: SceneStatus) => void
}

interface ViewState {
  readonly nodeId: string
  readonly yaw: number
  readonly pitch: number
}

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(
      canvas.getContext('webgl2') ||
        canvas.getContext('webgl') ||
        canvas.getContext('experimental-webgl'),
    )
  } catch {
    return false
  }
}

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function preloadImage(
  url: string,
  timeoutMs: number,
): { readonly promise: Promise<void>; readonly cancel: () => void } {
  let cancelled = false
  let timerId: number | null = null
  const img = new Image()

  const promise = new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId)
        timerId = null
      }
      img.onload = null
      img.onerror = null
    }

    const fail = (message: string) => {
      cleanup()
      if (!cancelled) {
        reject(new Error(message))
      }
    }

    const succeed = () => {
      cleanup()
      if (!cancelled) {
        resolve()
      }
    }

    if (!url.startsWith('data:')) {
      img.crossOrigin = 'anonymous'
    }

    timerId = window.setTimeout(() => {
      fail('Timed out loading panorama.')
    }, timeoutMs)

    img.onload = () => {
      if (cancelled) {
        cleanup()
        return
      }
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        fail('Invalid panorama dimensions.')
        return
      }
      if (typeof img.decode === 'function') {
        img.decode().then(succeed, succeed)
      } else {
        succeed()
      }
    }

    img.onerror = () => fail('Failed to load panorama image.')
    img.src = url
  })

  return {
    promise,
    cancel: () => {
      cancelled = true
      if (timerId !== null) {
        window.clearTimeout(timerId)
        timerId = null
      }
      img.onload = null
      img.onerror = null
      img.src = ''
    },
  }
}

function destroyViewerSafely(
  viewer: PannellumViewerInstance | null,
  onLoad?: PannellumEventListener,
  onError?: PannellumEventListener,
) {
  if (!viewer) {
    return
  }
  try {
    if (onLoad) viewer.off('load', onLoad)
    if (onError) viewer.off('error', onError)
    viewer.off()
  } catch {
    // Ignore listener teardown errors on partially initialized instances.
  }
  try {
    viewer.destroy()
  } catch {
    // Ignore destroy errors if WebGL context was already lost.
  }
}

function WalkViewerSession({
  round,
  assets,
  roundToken,
  phase,
  resetSignal,
  onReady,
  onError,
  onStatusChange,
}: WalkViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewerRef = useRef<PannellumViewerInstance | null>(null)
  const listenersRef = useRef<{
    onLoad: PannellumEventListener
    onError: PannellumEventListener
  } | null>(null)

  const onReadyRef = useRef(onReady)
  const onErrorRef = useRef(onError)
  const onStatusChangeRef = useRef(onStatusChange)

  const generationRef = useRef(0)
  const stepGenerationRef = useRef(0)
  const reportedReadyTokenRef = useRef<number | null>(null)
  const initialTimeoutRef = useRef<number | null>(null)
  const stepTimeoutRef = useRef<number | null>(null)
  const activePreloadRef = useRef<{ cancel: () => void } | null>(null)
  const pendingViewRef = useRef<ViewState | null>(null)
  const lastValidViewRef = useRef<ViewState>({
    nodeId: round.startNodeId,
    yaw: round.initialYaw,
    pitch: round.initialPitch,
  })
  const isRecoveringRef = useRef(false)
  const isFallbackRef = useRef(false)
  const isInitialLoadedRef = useRef(false)
  const isSteppingRef = useRef(false)
  const currentNodeIdRef = useRef(round.startNodeId)
  const prevPhaseRef = useRef<Phase>(phase)
  const phaseRef = useRef<Phase>(phase)
  const lastResetSignalRef = useRef(resetSignal)

  const [fallback, setFallback] = useState(false)
  const [currentNodeId, setCurrentNodeId] = useState(round.startNodeId)
  const [isInitialLoaded, setIsInitialLoaded] = useState(false)
  const [isStepping, setIsStepping] = useState(false)
  const [stepError, setStepError] = useState<string | null>(null)

  const nodesById = useMemo(() => {
    const record: Record<string, WalkNode> = {}
    for (const node of round.nodes) {
      record[node.id] = node
    }
    return record
  }, [round.nodes])

  const nodesByIdRef = useRef(nodesById)
  const assetsRef = useRef(assets)
  const roundRef = useRef(round)

  useEffect(() => {
    onReadyRef.current = onReady
    onErrorRef.current = onError
    onStatusChangeRef.current = onStatusChange
    nodesByIdRef.current = nodesById
    assetsRef.current = assets
    roundRef.current = round
    phaseRef.current = phase
  })

  useEffect(() => {
    isFallbackRef.current = fallback
    isInitialLoadedRef.current = isInitialLoaded
    isSteppingRef.current = isStepping
    currentNodeIdRef.current = currentNodeId
  }, [fallback, isInitialLoaded, isStepping, currentNodeId])

  const clearTimersAndPreload = useCallback(() => {
    if (initialTimeoutRef.current !== null) {
      window.clearTimeout(initialTimeoutRef.current)
      initialTimeoutRef.current = null
    }
    if (stepTimeoutRef.current !== null) {
      window.clearTimeout(stepTimeoutRef.current)
      stepTimeoutRef.current = null
    }
    if (activePreloadRef.current) {
      activePreloadRef.current.cancel()
      activePreloadRef.current = null
    }
  }, [])

  const enterFallback = useCallback(
    (generation: number) => {
      if (generation !== generationRef.current || isFallbackRef.current) {
        return
      }
      isFallbackRef.current = true
      clearTimersAndPreload()
      pendingViewRef.current = null
      isRecoveringRef.current = false
      const listeners = listenersRef.current
      destroyViewerSafely(
        viewerRef.current,
        listeners?.onLoad,
        listeners?.onError,
      )
      viewerRef.current = null
      listenersRef.current = null
      isSteppingRef.current = false
      setIsStepping(false)
      setStepError(null)
      setFallback(true)
    },
    [clearTimersAndPreload],
  )

  // Emit status changes to parent.
  useEffect(() => {
    if (fallback) {
      onStatusChangeRef.current?.({
        isWalk: true,
        isFallback: true,
        currentNodeId: null,
        canReset: true,
        fallbackMessage: FALLBACK_MESSAGE,
        stepError: null,
      })
      return
    }
    onStatusChangeRef.current?.({
      isWalk: true,
      isFallback: false,
      currentNodeId,
      canReset: true,
      fallbackMessage: null,
      stepError,
    })
  }, [fallback, currentNodeId, stepError, roundToken])

  const requestStep = useCallback(
    (
      targetNodeId: string,
      targetYaw: number,
      targetPitch = 0,
      options?: {
        readonly allowSameNode?: boolean
        readonly clearError?: boolean
      },
    ) => {
      const viewer = viewerRef.current
      if (
        !viewer ||
        isFallbackRef.current ||
        !isInitialLoadedRef.current ||
        isSteppingRef.current ||
        phaseRef.current === 'revealed'
      ) {
        return
      }
      if (!options?.allowSameNode && targetNodeId === currentNodeIdRef.current) {
        return
      }
      const targetNode = nodesByIdRef.current[targetNodeId]
      const targetAsset = targetNode
        ? assetsRef.current[targetNode.sphereAssetId]
        : undefined
      if (!targetNode || !targetAsset) {
        setStepError(STEP_ERROR_MESSAGE)
        return
      }

      const mountGen = generationRef.current
      const stepGen = ++stepGenerationRef.current
      isSteppingRef.current = true
      setIsStepping(true)
      if (options?.clearError !== false) {
        setStepError(null)
      }

      // Snapshot current valid view before attempting transition.
      try {
        lastValidViewRef.current = {
          nodeId: viewer.getScene() || currentNodeIdRef.current,
          yaw: viewer.getYaw(),
          pitch: viewer.getPitch(),
        }
      } catch {
        // Retain prior snapshot.
      }

      if (activePreloadRef.current) {
        activePreloadRef.current.cancel()
      }
      const preload = preloadImage(targetAsset.url, LOAD_TIMEOUT_MS)
      activePreloadRef.current = preload

      preload.promise.then(
        () => {
          if (
            mountGen !== generationRef.current ||
            stepGen !== stepGenerationRef.current ||
            isFallbackRef.current ||
            !viewerRef.current
          ) {
            return
          }
          activePreloadRef.current = null
          pendingViewRef.current = {
            nodeId: targetNodeId,
            yaw: targetYaw,
            pitch: targetPitch,
          }
          isRecoveringRef.current = false
          if (stepTimeoutRef.current !== null) {
            window.clearTimeout(stepTimeoutRef.current)
          }
          stepTimeoutRef.current = window.setTimeout(() => {
            if (
              mountGen !== generationRef.current ||
              stepGen !== stepGenerationRef.current
            ) {
              return
            }
            stepTimeoutRef.current = null
            pendingViewRef.current = null
            isSteppingRef.current = false
            setIsStepping(false)
            setStepError(STEP_ERROR_MESSAGE)
          }, LOAD_TIMEOUT_MS)

          try {
            viewerRef.current.loadScene(targetNodeId, targetPitch, targetYaw)
          } catch {
            if (stepTimeoutRef.current !== null) {
              window.clearTimeout(stepTimeoutRef.current)
              stepTimeoutRef.current = null
            }
            pendingViewRef.current = null
            isSteppingRef.current = false
            setIsStepping(false)
            setStepError(STEP_ERROR_MESSAGE)
          }
        },
        () => {
          if (
            mountGen !== generationRef.current ||
            stepGen !== stepGenerationRef.current
          ) {
            return
          }
          activePreloadRef.current = null
          pendingViewRef.current = null
          isSteppingRef.current = false
          setIsStepping(false)
          setStepError(STEP_ERROR_MESSAGE)
        },
      )
    },
    [],
  )

  const requestStepRef = useRef(requestStep)
  useEffect(() => {
    requestStepRef.current = requestStep
  }, [requestStep])

  const resetToStart = useCallback(
    (forceImmediate = false) => {
      const activeRound = roundRef.current
      if (isFallbackRef.current) {
        return
      }
      const viewer = viewerRef.current
      if (!viewer || !isInitialLoadedRef.current) {
        return
      }

      // Cancel any pending step preload so reveal/reset cleanly takes priority.
      if (isSteppingRef.current) {
        stepGenerationRef.current += 1
        if (activePreloadRef.current) {
          activePreloadRef.current.cancel()
          activePreloadRef.current = null
        }
        if (stepTimeoutRef.current !== null) {
          window.clearTimeout(stepTimeoutRef.current)
          stepTimeoutRef.current = null
        }
        pendingViewRef.current = null
        isSteppingRef.current = false
        setIsStepping(false)
      }

      setStepError(null)

      let activeSceneId = currentNodeIdRef.current
      try {
        activeSceneId = viewer.getScene() || activeSceneId
      } catch {
        // Fall back to tracked node id.
      }

      if (activeSceneId === activeRound.startNodeId) {
        try {
          const animated = forceImmediate || prefersReducedMotion() ? 0 : 350
          viewer.lookAt(
            activeRound.initialPitch,
            activeRound.initialYaw,
            DEFAULT_HFOV,
            animated,
          )
        } catch {
          // Ignore lookAt error on disposed viewer.
        }
        return
      }

      requestStep(
        activeRound.startNodeId,
        activeRound.initialYaw,
        activeRound.initialPitch,
        { allowSameNode: true, clearError: true },
      )
    },
    [requestStep],
  )

  // Initialize and tear down Pannellum for this mounted walk session.
  useEffect(() => {
    const activeRound = roundRef.current
    const activeAssets = assetsRef.current
    const generation = ++generationRef.current
    stepGenerationRef.current += 1
    reportedReadyTokenRef.current = null
    pendingViewRef.current = null
    isRecoveringRef.current = false
    isFallbackRef.current = false
    isInitialLoadedRef.current = false
    isSteppingRef.current = false
    currentNodeIdRef.current = activeRound.startNodeId
    lastValidViewRef.current = {
      nodeId: activeRound.startNodeId,
      yaw: activeRound.initialYaw,
      pitch: activeRound.initialPitch,
    }
    clearTimersAndPreload()

    if (!supportsWebGL()) {
      const id = window.setTimeout(() => enterFallback(generation), 0)
      return () => {
        window.clearTimeout(id)
        generationRef.current += 1
        clearTimersAndPreload()
      }
    }

    const startNode = activeRound.nodes.find(
      (node) => node.id === activeRound.startNodeId,
    )
    const startAsset = startNode
      ? activeAssets[startNode.sphereAssetId]
      : undefined
    if (!startNode || !startAsset) {
      const id = window.setTimeout(() => enterFallback(generation), 0)
      return () => {
        window.clearTimeout(id)
        generationRef.current += 1
        clearTimersAndPreload()
      }
    }

    const init = async () => {
      try {
        await Promise.all([
          import('pannellum/build/pannellum.js'),
          import('pannellum/build/pannellum.css'),
        ])
      } catch {
        enterFallback(generation)
        return
      }

      if (generation !== generationRef.current || isFallbackRef.current) {
        return
      }

      const pannellum = window.pannellum
      const container = containerRef.current
      if (!pannellum || !container) {
        enterFallback(generation)
        return
      }

      const scenes: Record<string, PannellumSceneConfig> = {}
      for (const node of activeRound.nodes) {
        const nodeAsset = activeAssets[node.sphereAssetId]
        if (!nodeAsset) {
          continue
        }
        const hotSpots: PannellumHotSpot[] = node.links.map((link) => ({
          pitch: link.pitch,
          yaw: link.yaw,
          type: 'custom',
          cssClass: 'scene-hotspot',
          createTooltipFunc: (hotSpotDiv) => {
            hotSpotDiv.setAttribute('role', 'button')
            hotSpotDiv.setAttribute('tabindex', '0')
            hotSpotDiv.setAttribute('aria-label', link.label)
            const tooltip = document.createElement('span')
            tooltip.className = 'scene-hotspot-tooltip'
            tooltip.textContent = link.label
            hotSpotDiv.appendChild(tooltip)
            hotSpotDiv.addEventListener('keydown', (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                requestStepRef.current(link.targetNodeId, link.arrivalYaw)
              }
            })
          },
          clickHandlerFunc: () => {
            requestStepRef.current(link.targetNodeId, link.arrivalYaw)
          },
        }))

        scenes[node.id] = {
          type: 'equirectangular',
          panorama: nodeAsset.url,
          yaw: node.id === activeRound.startNodeId ? activeRound.initialYaw : 0,
          pitch:
            node.id === activeRound.startNodeId ? activeRound.initialPitch : 0,
          hfov: DEFAULT_HFOV,
          autoLoad: false,
          hotSpots,
        }
      }

      if (!scenes[activeRound.startNodeId]) {
        enterFallback(generation)
        return
      }

      initialTimeoutRef.current = window.setTimeout(() => {
        enterFallback(generation)
      }, LOAD_TIMEOUT_MS)

      let viewer: PannellumViewerInstance
      try {
        viewer = pannellum.viewer(container, {
          default: {
            firstScene: activeRound.startNodeId,
            sceneFadeDuration: prefersReducedMotion() ? 0 : 250,
            autoLoad: true,
            showControls: false,
            showZoomCtrl: false,
            showFullscreenCtrl: false,
            compass: false,
            keyboardZoom: true,
            mouseZoom: true,
            doubleClickZoom: true,
            disableKeyboardCtrl: false,
            capturedKeyNumbers: PANN_CAPTURED_KEYS,
            hfov: DEFAULT_HFOV,
          },
          scenes,
        })
      } catch {
        enterFallback(generation)
        return
      }

      const handleLoad: PannellumEventListener = () => {
        if (generation !== generationRef.current || isFallbackRef.current) {
          return
        }
        if (initialTimeoutRef.current !== null) {
          window.clearTimeout(initialTimeoutRef.current)
          initialTimeoutRef.current = null
        }
        if (stepTimeoutRef.current !== null) {
          window.clearTimeout(stepTimeoutRef.current)
          stepTimeoutRef.current = null
        }

        const pending = pendingViewRef.current
        pendingViewRef.current = null

        let activeNodeId = pending?.nodeId ?? activeRound.startNodeId
        try {
          activeNodeId = viewer.getScene() || activeNodeId
        } catch {
          // Use fallback node id.
        }

        let yaw = pending?.yaw ?? activeRound.initialYaw
        let pitch = pending?.pitch ?? activeRound.initialPitch
        try {
          yaw = viewer.getYaw()
          pitch = viewer.getPitch()
        } catch {
          // Use fallback orientation.
        }

        currentNodeIdRef.current = activeNodeId
        setCurrentNodeId(activeNodeId)
        lastValidViewRef.current = { nodeId: activeNodeId, yaw, pitch }

        const wasRecovering = isRecoveringRef.current
        isRecoveringRef.current = false
        isSteppingRef.current = false
        setIsStepping(false)
        if (!wasRecovering) {
          setStepError(null)
        }

        if (!isInitialLoadedRef.current) {
          isInitialLoadedRef.current = true
          setIsInitialLoaded(true)
          if (reportedReadyTokenRef.current !== roundToken) {
            reportedReadyTokenRef.current = roundToken
            onReadyRef.current(roundToken)
          }
        }
      }

      const handleError: PannellumEventListener = () => {
        if (generation !== generationRef.current || isFallbackRef.current) {
          return
        }
        if (stepTimeoutRef.current !== null) {
          window.clearTimeout(stepTimeoutRef.current)
          stepTimeoutRef.current = null
        }
        if (!isInitialLoadedRef.current || isRecoveringRef.current) {
          enterFallback(generation)
          return
        }

        pendingViewRef.current = null
        isSteppingRef.current = false
        setIsStepping(false)
        setStepError(STEP_ERROR_MESSAGE)

        const previous = lastValidViewRef.current
        isRecoveringRef.current = true
        try {
          viewer.loadScene(previous.nodeId, previous.pitch, previous.yaw)
        } catch {
          enterFallback(generation)
        }
      }

      viewerRef.current = viewer
      listenersRef.current = { onLoad: handleLoad, onError: handleError }
      viewer.on('load', handleLoad)
      viewer.on('error', handleError)
    }

    void init()

    return () => {
      generationRef.current += 1
      stepGenerationRef.current += 1
      clearTimersAndPreload()
      const listeners = listenersRef.current
      destroyViewerSafely(
        viewerRef.current,
        listeners?.onLoad,
        listeners?.onError,
      )
      viewerRef.current = null
      listenersRef.current = null
    }
  }, [roundToken, clearTimersAndPreload, enterFallback])

  // Handle external resetSignal increments.
  useEffect(() => {
    if (lastResetSignalRef.current !== resetSignal) {
      lastResetSignalRef.current = resetSignal
      resetToStart(false)
    }
  }, [resetSignal, resetToStart])

  // On reveal, reset back to the starting viewpoint so players can compare against where they started.
  useEffect(() => {
    if (prevPhaseRef.current !== 'revealed' && phase === 'revealed') {
      resetToStart(true)
    }
    prevPhaseRef.current = phase
  }, [phase, resetToStart])

  const handleFallbackReady = useCallback((token: number) => {
    if (reportedReadyTokenRef.current === token) {
      return
    }
    reportedReadyTokenRef.current = token
    onReadyRef.current(token)
  }, [])

  const handleFallbackError = useCallback((token: number, error: AppError) => {
    onErrorRef.current(token, error)
  }, [])

  if (fallback) {
    return (
      <PhotoViewer
        asset={assets[round.fallbackAssetId]}
        roundToken={roundToken}
        phase={phase}
        resetSignal={resetSignal}
        onReady={handleFallbackReady}
        onError={handleFallbackError}
        emitStatus={false}
      />
    )
  }

  const currentNode = nodesById[currentNodeId]
  const currentAsset = currentNode
    ? assets[currentNode.sphereAssetId]
    : undefined
  const outgoingLinks = currentNode?.links ?? []
  const sceneDescription =
    currentAsset?.alt ??
    assets[round.fallbackAssetId]?.alt ??
    '360 degree campus panorama'

  return (
    <section
      className="scene-viewport"
      aria-label={sceneDescription}
      data-scene-kind="walk"
    >
      <div
        ref={containerRef}
        className="scene-walk-canvas"
        tabIndex={0}
        aria-label={`${sceneDescription}. Drag or use arrow keys to look around.`}
      />

      {!isInitialLoaded ? (
        <div className="scene-loading" role="status" aria-live="polite">
          <span className="scene-loading-pill">Loading 360° view…</span>
        </div>
      ) : null}

      <div
        className="scene-controls"
        role="toolbar"
        aria-label="360° view controls"
      >
        <div className="scene-controls-group">
          <span className="scene-control-badge">360° view</span>
          {phase === 'guessing' && outgoingLinks.length > 0 ? (
            <span className="scene-control-hint">
              Explore nearby. Guess your starting spot.
            </span>
          ) : null}
          <button
            type="button"
            className="scene-control-btn"
            disabled={!isInitialLoaded || isStepping}
            onClick={() => resetToStart(false)}
          >
            Back to start
          </button>
        </div>

        {outgoingLinks.length > 0 && phase !== 'revealed' ? (
          <div
            className="scene-controls-group"
            role="group"
            aria-label="Nearby steps"
          >
            {outgoingLinks.map((link) => (
              <button
                key={`${currentNodeId}:${link.targetNodeId}:${link.yaw}:${link.pitch}`}
                type="button"
                className="scene-control-btn"
                disabled={!isInitialLoaded || isStepping}
                onClick={() => requestStep(link.targetNodeId, link.arrivalYaw)}
              >
                {link.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {isStepping ? (
        <span className="scene-sr-only" role="status" aria-live="polite">
          Moving to next view…
        </span>
      ) : null}
    </section>
  )
}

export default function WalkViewer(props: WalkViewerProps) {
  return (
    <WalkViewerSession
      key={`${props.roundToken}:${props.round.id}`}
      {...props}
    />
  )
}
