import { useEffect, useRef } from 'react'
import type { RevealPanelProps } from '../contracts'

export function RevealPanel({ result, isLastRound, onAdvance, photo }: RevealPanelProps) {
  const advanceButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    advanceButton.current?.focus()
  }, [result.roundId])

  return (
    <section className="reveal-panel" aria-label="Round result">
      <div className="reveal-place">
        {photo && <img src={photo.url} alt="" />}
        <div>
          <h3>{result.label}</h3>
          {photo && <a href={photo.credit.sourceUrl} target="_blank" rel="noopener noreferrer">
            Photo by {photo.credit.creator}
          </a>}
        </div>
      </div>
      <div className="reveal-score">
        {result.reason === 'timeout_with_pin' && <strong>Time’s up · Submitted last pin</strong>}
        <h2 className="reveal-panel__lead">
          {result.distanceMeters === null ? 'Time’s up · No guess' :
            <><b>{result.distanceMeters.toLocaleString('en-US')} m</b> away</>}
          <span className="sr-only"> · </span>
          <span className="reveal-points">{result.points.toLocaleString('en-US')} / 1,000 points</span>
        </h2>
        <progress value={result.points} max={1000} aria-label="Round score" />
      </div>
      <button ref={advanceButton} type="button" className="cow-action reveal-panel__advance" onClick={onAdvance}>
        {isLastRound ? 'See results' : 'Next round'}
      </button>
    </section>
  )
}
