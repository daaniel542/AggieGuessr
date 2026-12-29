import { useEffect, useRef, useState } from 'react'
import type { RevealPanelProps } from '../contracts'
import { RevealCelebration } from './RevealCelebration'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function useAnimatedPoints(targetPoints: number, roundId: string): number {
  const [displayed, setDisplayed] = useState(() =>
    prefersReducedMotion() || targetPoints <= 0 ? targetPoints : 0,
  )

  useEffect(() => {
    if (prefersReducedMotion() || targetPoints <= 0) {
      return
    }

    const durationMs = 520
    const startedAt = performance.now()
    let rafId = 0

    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / durationMs)
      const eased = 1 - (1 - t) ** 3
      setDisplayed(Math.round(targetPoints * eased))
      if (t < 1) {
        rafId = window.requestAnimationFrame(step)
      }
    }

    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [roundId, targetPoints])

  return prefersReducedMotion() || targetPoints <= 0 ? targetPoints : displayed
}

function RevealPanelSession({ result, isLastRound, onAdvance, photo }: RevealPanelProps) {
  const advanceButton = useRef<HTMLButtonElement>(null)
  const onAdvanceRef = useRef(onAdvance)
  const animatedPoints = useAnimatedPoints(result.points, result.roundId)

  useEffect(() => {
    onAdvanceRef.current = onAdvance
  }, [onAdvance])

  useEffect(() => {
    advanceButton.current?.focus()
  }, [result.roundId])

  useEffect(() => {
    if (!isLastRound) return
    const timer = window.setTimeout(() => onAdvanceRef.current(), 5000)
    return () => window.clearTimeout(timer)
  }, [isLastRound, result.roundId])

  return (
    <>
      {result.distanceMeters !== null && (
        <RevealCelebration roundId={result.roundId} points={result.points} />
      )}
      <section className="reveal-panel" aria-label="Round result">
        <div className="reveal-place">
          {photo && (
            <img
              src={photo.url}
              alt=""
              onError={(event) => {
                event.currentTarget.hidden = true
              }}
            />
          )}
          <h3>{result.label}</h3>
        </div>
        <div className="reveal-score">
          {result.reason === 'timeout_with_pin' && <strong>Time’s up · Submitted last pin</strong>}
          <h2 className="reveal-panel__lead">
            {result.distanceMeters === null ? 'Time’s up · No guess' :
              <><b>{result.distanceMeters.toLocaleString('en-US')} m</b> away</>}
            <span className="sr-only"> · </span>
            <span className="reveal-points">
              {animatedPoints.toLocaleString('en-US')} / 1,000 points
            </span>
          </h2>
          <progress value={animatedPoints} max={1000} aria-label="Round score" />
        </div>
        <button ref={advanceButton} type="button" className="cow-action reveal-panel__advance" onClick={onAdvance}>
          {isLastRound ? 'See results' : 'Next round'}
        </button>
      </section>
    </>
  )
}

export function RevealPanel(props: RevealPanelProps) {
  return <RevealPanelSession key={props.result.roundId} {...props} />
}
