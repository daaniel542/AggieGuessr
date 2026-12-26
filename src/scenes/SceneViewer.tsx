import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useRef,
  type ReactNode,
} from 'react'
import type { SceneStatus, SceneViewerProps } from '../contracts'
import { PhotoViewer } from './PhotoViewer'
import './scene-viewer.css'

const WalkViewer = lazy(() => import('./WalkViewer'))

const FALLBACK_STATUS: SceneStatus = {
  isWalk: true,
  isFallback: true,
  currentNodeId: null,
  canReset: true,
  fallbackMessage: '360° unavailable. You can still guess from this photo.',
  stepError: null,
}

interface WalkErrorBoundaryProps {
  readonly resetKey: string
  readonly fallback: ReactNode
  readonly onFallback: () => void
  readonly children: ReactNode
}

interface WalkErrorBoundaryState {
  readonly hasError: boolean
  readonly resetKey: string
}

class WalkErrorBoundary extends Component<
  WalkErrorBoundaryProps,
  WalkErrorBoundaryState
> {
  constructor(props: WalkErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, resetKey: props.resetKey }
  }

  static getDerivedStateFromProps(
    props: WalkErrorBoundaryProps,
    state: WalkErrorBoundaryState,
  ): WalkErrorBoundaryState | null {
    if (props.resetKey !== state.resetKey) {
      return { hasError: false, resetKey: props.resetKey }
    }
    return null
  }

  static getDerivedStateFromError(): Partial<WalkErrorBoundaryState> {
    return { hasError: true }
  }

  componentDidCatch() {
    this.props.onFallback()
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback
    }
    return this.props.children
  }
}

function SceneLoadingFallback() {
  return (
    <section className="scene-viewport" aria-label="Loading 360° view">
      <div className="scene-loading" role="status" aria-live="polite">
        <span className="scene-loading-pill">Loading 360° view…</span>
      </div>
    </section>
  )
}

export function SceneViewer({
  round,
  assets,
  roundToken,
  phase,
  resetSignal,
  onReady,
  onError,
  onStatusChange,
}: SceneViewerProps) {
  const onStatusChangeRef = useRef(onStatusChange)
  useEffect(() => {
    onStatusChangeRef.current = onStatusChange
  })

  useEffect(() => {
    if (round.kind === 'photo') {
      onStatusChangeRef.current?.({
        isWalk: false,
        isFallback: false,
        currentNodeId: null,
        canReset: true,
        fallbackMessage: null,
        stepError: null,
      })
    }
  }, [round.kind, roundToken])

  if (round.kind === 'photo') {
    return (
      <PhotoViewer
        asset={assets[round.assetId]}
        roundToken={roundToken}
        phase={phase}
        resetSignal={resetSignal}
        onReady={onReady}
        onError={onError}
        emitStatus={false}
      />
    )
  }

  const fallbackPhoto = (
    <PhotoViewer
      asset={assets[round.fallbackAssetId]}
      roundToken={roundToken}
      phase={phase}
      resetSignal={resetSignal}
      onReady={onReady}
      onError={onError}
      emitStatus={false}
    />
  )

  return (
    <WalkErrorBoundary
      resetKey={`${roundToken}:${round.id}`}
      fallback={fallbackPhoto}
      onFallback={() => onStatusChange?.(FALLBACK_STATUS)}
    >
      <Suspense fallback={<SceneLoadingFallback />}>
        <WalkViewer
          round={round}
          assets={assets}
          roundToken={roundToken}
          phase={phase}
          resetSignal={resetSignal}
          onReady={onReady}
          onError={onError}
          onStatusChange={onStatusChange}
        />
      </Suspense>
    </WalkErrorBoundary>
  )
}
