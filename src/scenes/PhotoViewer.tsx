import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  LOAD_TIMEOUT_MS,
  type AppError,
  type Asset,
  type Phase,
  type SceneStatus,
} from '../contracts'

const MIN_ZOOM = 1
const MAX_ZOOM = 4
const ZOOM_STEP = 0.5
const WHEEL_ZOOM_SENSITIVITY = 0.0022
const KEY_PAN_STEP = 48

interface PanOffset {
  readonly x: number
  readonly y: number
}

interface Dimensions {
  readonly width: number
  readonly height: number
}

export interface PhotoViewerProps {
  readonly asset: Asset | undefined
  readonly roundToken: number
  readonly phase: Phase
  readonly resetSignal: number
  readonly onReady: (roundToken: number) => void
  readonly onError: (roundToken: number, error: AppError) => void
  readonly onStatusChange?: (status: SceneStatus) => void
  readonly emitStatus?: boolean
  readonly ariaLabel?: string
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))
}

function computeBaseDimensions(
  container: Dimensions,
  natural: Dimensions | null,
): Dimensions {
  if (
    !natural ||
    container.width <= 0 ||
    container.height <= 0 ||
    natural.width <= 0 ||
    natural.height <= 0
  ) {
    return { width: 0, height: 0 }
  }
  const scale = Math.min(
    container.width / natural.width,
    container.height / natural.height,
  )
  return {
    width: natural.width * scale,
    height: natural.height * scale,
  }
}

function clampPan(
  pan: PanOffset,
  zoom: number,
  container: Dimensions,
  natural: Dimensions | null,
): PanOffset {
  if (zoom <= MIN_ZOOM) {
    return { x: 0, y: 0 }
  }
  const base = computeBaseDimensions(container, natural)
  if (base.width <= 0 || base.height <= 0) {
    return { x: 0, y: 0 }
  }
  const maxX = Math.max(0, (base.width * zoom - container.width) / 2)
  const maxY = Math.max(0, (base.height * zoom - container.height) / 2)
  return {
    x: Math.min(maxX, Math.max(-maxX, pan.x)),
    y: Math.min(maxY, Math.max(-maxY, pan.y)),
  }
}

function PhotoViewerSession({
  asset,
  roundToken,
  phase,
  resetSignal,
  onReady,
  onError,
  onStatusChange,
  emitStatus = true,
  ariaLabel,
}: PhotoViewerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)

  const onReadyRef = useRef(onReady)
  const onErrorRef = useRef(onError)
  const onStatusChangeRef = useRef(onStatusChange)

  const generationRef = useRef(0)
  const reportedReadyTokenRef = useRef<number | null>(null)
  const reportedErrorTokenRef = useRef<number | null>(null)
  const timeoutRef = useRef<number | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)

  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [pan, setPan] = useState<PanOffset>({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const [isLoaded, setIsLoaded] = useState(false)
  const [naturalSize, setNaturalSize] = useState<Dimensions | null>(null)
  const [containerSize, setContainerSize] = useState<Dimensions>({
    width: 0,
    height: 0,
  })
  const [trackedResetSignal, setTrackedResetSignal] = useState(resetSignal)
  const [trackedPhase, setTrackedPhase] = useState<Phase>(phase)

  // Reset zoom/pan cleanly without remounting the image when resetSignal increments
  // or when transitioning into the reveal phase.
  if (trackedResetSignal !== resetSignal) {
    setTrackedResetSignal(resetSignal)
    setZoom(MIN_ZOOM)
    setPan({ x: 0, y: 0 })
    setIsDragging(false)
  } else if (trackedPhase !== phase) {
    setTrackedPhase(phase)
    if (phase === 'revealed') {
      setZoom(MIN_ZOOM)
      setPan({ x: 0, y: 0 })
      setIsDragging(false)
    }
  }

  const zoomRef = useRef(zoom)
  const panRef = useRef(pan)
  const naturalRef = useRef(naturalSize)
  const containerSizeRef = useRef(containerSize)

  useEffect(() => {
    onReadyRef.current = onReady
    onErrorRef.current = onError
    onStatusChangeRef.current = onStatusChange
  })

  useEffect(() => {
    zoomRef.current = zoom
    panRef.current = pan
    naturalRef.current = naturalSize
    containerSizeRef.current = containerSize
  }, [zoom, pan, naturalSize, containerSize])

  // Clear any in-flight drag state when view resets or entering reveal.
  useEffect(() => {
    if (phase === 'revealed' || resetSignal > 0) {
      dragRef.current = null
    }
  }, [phase, resetSignal])

  const clearLoadTimeout = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }, [])

  const resetView = useCallback(() => {
    dragRef.current = null
    setIsDragging(false)
    setZoom(MIN_ZOOM)
    setPan({ x: 0, y: 0 })
  }, [])

  const applyZoom = useCallback(
    (nextZoomRaw: number, focalClientPoint?: { x: number; y: number }) => {
      const prevZoom = zoomRef.current
      const nextZoom = clampZoom(nextZoomRaw)
      if (Math.abs(nextZoom - prevZoom) < 0.001) {
        return
      }
      const container = containerSizeRef.current
      const natural = naturalRef.current
      let nextPan = panRef.current

      if (focalClientPoint && stageRef.current && nextZoom > MIN_ZOOM) {
        const rect = stageRef.current.getBoundingClientRect()
        const offsetX = focalClientPoint.x - (rect.left + rect.width / 2)
        const offsetY = focalClientPoint.y - (rect.top + rect.height / 2)
        const ratio = nextZoom / prevZoom
        nextPan = {
          x: offsetX - (offsetX - nextPan.x) * ratio,
          y: offsetY - (offsetY - nextPan.y) * ratio,
        }
      }

      const clamped = clampPan(nextPan, nextZoom, container, natural)
      zoomRef.current = nextZoom
      panRef.current = clamped
      setZoom(nextZoom)
      setPan(clamped)
    },
    [],
  )

  const reportReady = useCallback(
    (generation: number, token: number) => {
      if (
        generation !== generationRef.current ||
        reportedReadyTokenRef.current === token ||
        reportedErrorTokenRef.current === token
      ) {
        return
      }
      clearLoadTimeout()
      reportedReadyTokenRef.current = token
      setIsLoaded(true)
      onReadyRef.current(token)
    },
    [clearLoadTimeout],
  )

  const reportError = useCallback(
    (generation: number, token: number, error: AppError) => {
      if (
        generation !== generationRef.current ||
        reportedReadyTokenRef.current === token ||
        reportedErrorTokenRef.current === token
      ) {
        return
      }
      clearLoadTimeout()
      reportedErrorTokenRef.current = token
      setIsLoaded(false)
      onErrorRef.current(token, error)
    },
    [clearLoadTimeout],
  )

  // Emit non-walk status when used directly for a photo round.
  useEffect(() => {
    if (!emitStatus) {
      return
    }
    onStatusChangeRef.current?.({
      isWalk: false,
      isFallback: false,
      currentNodeId: null,
      canReset: true,
      fallbackMessage: null,
      stepError: null,
    })
  }, [emitStatus, roundToken])

  // Track container dimensions and re-clamp pan on resize.
  useEffect(() => {
    const el = stageRef.current
    if (!el) {
      return
    }
    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      const next: Dimensions = { width: rect.width, height: rect.height }
      containerSizeRef.current = next
      setContainerSize(next)
      setPan((prev) => clampPan(prev, zoomRef.current, next, naturalRef.current))
    }
    updateSize()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize)
      return () => window.removeEventListener('resize', updateSize)
    }
    const observer = new ResizeObserver(updateSize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Load lifecycle and timeout guard per mounted session.
  const assetUrl = asset?.url ?? null
  useEffect(() => {
    const generation = ++generationRef.current
    reportedReadyTokenRef.current = null
    reportedErrorTokenRef.current = null
    clearLoadTimeout()

    if (!assetUrl) {
      reportError(generation, roundToken, {
        code: 'asset_load',
        message: 'Scene photo is unavailable.',
        retryable: true,
      })
      return () => {
        generationRef.current += 1
        clearLoadTimeout()
      }
    }

    timeoutRef.current = window.setTimeout(() => {
      reportError(generation, roundToken, {
        code: 'timeout_load',
        message: 'Photo took too long to load. Please retry.',
        retryable: true,
      })
    }, LOAD_TIMEOUT_MS)

    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const dims = { width: img.naturalWidth, height: img.naturalHeight }
      const finalize = () => {
        if (generation === generationRef.current) {
          naturalRef.current = dims
          setNaturalSize(dims)
        }
        reportReady(generation, roundToken)
      }
      if (typeof img.decode === 'function') {
        img.decode().then(finalize, finalize)
      } else {
        finalize()
      }
    }

    return () => {
      generationRef.current += 1
      clearLoadTimeout()
    }
  }, [assetUrl, roundToken, clearLoadTimeout, reportReady, reportError])

  // Non-passive wheel handler so zooming never scrolls the page.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) {
      return
    }
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const delta = -event.deltaY * WHEEL_ZOOM_SENSITIVITY
      if (Math.abs(delta) < 0.0001) {
        return
      }
      const nextZoom = zoomRef.current * Math.exp(delta)
      applyZoom(nextZoom, { x: event.clientX, y: event.clientY })
    }
    stage.addEventListener('wheel', handleWheel, { passive: false })
    return () => stage.removeEventListener('wheel', handleWheel)
  }, [applyZoom])

  const handleImageLoad = useCallback(() => {
    const generation = generationRef.current
    const img = imgRef.current
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      reportError(generation, roundToken, {
        code: 'asset_load',
        message: 'Could not load the scene photo.',
        retryable: true,
      })
      return
    }
    const dims = { width: img.naturalWidth, height: img.naturalHeight }
    naturalRef.current = dims
    setNaturalSize(dims)
    const finalize = () => {
      reportReady(generation, roundToken)
    }
    if (typeof img.decode === 'function') {
      img.decode().then(finalize, finalize)
    } else {
      finalize()
    }
  }, [roundToken, reportReady, reportError])

  const handleImageError = useCallback(() => {
    reportError(generationRef.current, roundToken, {
      code: 'asset_load',
      message: 'Could not load the scene photo.',
      retryable: true,
    })
  }, [roundToken, reportError])

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || zoomRef.current <= MIN_ZOOM) {
        return
      }
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: panRef.current.x,
        originY: panRef.current.y,
      }
      setIsDragging(true)
    },
    [],
  )

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) {
        return
      }
      const next = {
        x: drag.originX + (event.clientX - drag.startX),
        y: drag.originY + (event.clientY - drag.startY),
      }
      const clamped = clampPan(
        next,
        zoomRef.current,
        containerSizeRef.current,
        naturalRef.current,
      )
      panRef.current = clamped
      setPan(clamped)
    },
    [],
  )

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    dragRef.current = null
    setIsDragging(false)
  }, [])

  const handleStageKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        applyZoom(zoomRef.current + ZOOM_STEP)
        return
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        applyZoom(zoomRef.current - ZOOM_STEP)
        return
      }
      if (event.key === '0') {
        event.preventDefault()
        resetView()
        return
      }
      if (zoomRef.current <= MIN_ZOOM) {
        return
      }
      let dx = 0
      let dy = 0
      if (event.key === 'ArrowLeft') dx = KEY_PAN_STEP
      else if (event.key === 'ArrowRight') dx = -KEY_PAN_STEP
      else if (event.key === 'ArrowUp') dy = KEY_PAN_STEP
      else if (event.key === 'ArrowDown') dy = -KEY_PAN_STEP
      else return

      event.preventDefault()
      const clamped = clampPan(
        { x: panRef.current.x + dx, y: panRef.current.y + dy },
        zoomRef.current,
        containerSizeRef.current,
        naturalRef.current,
      )
      panRef.current = clamped
      setPan(clamped)
    },
    [applyZoom, resetView],
  )

  const baseDimensions = computeBaseDimensions(containerSize, naturalSize)
  const isZoomed = zoom > MIN_ZOOM + 0.001
  const canReset = isZoomed || pan.x !== 0 || pan.y !== 0
  const label = ariaLabel ?? asset?.alt ?? 'Round photo'

  return (
    <section
      className="scene-viewport"
      aria-label={label}
      data-scene-kind="photo"
    >
      <div
        ref={stageRef}
        className="scene-photo-stage"
        tabIndex={0}
        role="img"
        aria-label={label}
        data-zoomed={isZoomed ? 'true' : 'false'}
        data-dragging={isDragging ? 'true' : 'false'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={handleStageKeyDown}
      >
        {assetUrl ? (
          <img
            ref={imgRef}
            className="scene-photo-img"
            src={assetUrl}
            alt={asset?.alt ?? ''}
            draggable={false}
            data-loaded={isLoaded ? 'true' : 'false'}
            style={
              baseDimensions.width > 0 && baseDimensions.height > 0
                ? {
                    width: `${baseDimensions.width}px`,
                    height: `${baseDimensions.height}px`,
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  }
                : {
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                  }
            }
            onLoad={handleImageLoad}
            onError={handleImageError}
          />
        ) : null}
      </div>

      {!isLoaded && assetUrl ? (
        <div className="scene-loading" role="status" aria-live="polite">
          <span className="scene-loading-pill">Loading view…</span>
        </div>
      ) : null}

      <div
        className="scene-controls"
        role="toolbar"
        aria-label="Photo view controls"
      >
        <div className="scene-controls-group">
          <button
            type="button"
            className="scene-control-btn scene-control-btn-icon"
            aria-label="Zoom in"
            disabled={zoom >= MAX_ZOOM - 0.001}
            onClick={() => applyZoom(zoomRef.current + ZOOM_STEP)}
          >
            +
          </button>
          <span className="scene-zoom-readout" aria-live="polite">
            {zoom.toFixed(1)}×
          </span>
          <button
            type="button"
            className="scene-control-btn scene-control-btn-icon"
            aria-label="Zoom out"
            disabled={zoom <= MIN_ZOOM + 0.001}
            onClick={() => applyZoom(zoomRef.current - ZOOM_STEP)}
          >
            −
          </button>
          <button
            type="button"
            className="scene-control-btn"
            disabled={!canReset}
            onClick={resetView}
          >
            Reset view
          </button>
        </div>
      </div>
    </section>
  )
}

export function PhotoViewer(props: PhotoViewerProps) {
  return (
    <PhotoViewerSession
      key={`${props.roundToken}:${props.asset?.url ?? ''}`}
      {...props}
    />
  )
}
