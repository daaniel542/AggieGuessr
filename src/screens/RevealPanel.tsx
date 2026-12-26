import { useEffect, useRef } from 'react'
import type { RevealPanelProps } from '../contracts'

const numberFormatter = new Intl.NumberFormat('en-US')

export function RevealPanel({
  result,
  isLastRound,
  onAdvance,
  assetCredit = null,
}: RevealPanelProps) {
  const advanceButtonRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    advanceButtonRef.current?.focus()
  }, [result.roundId])

  const formattedPoints = numberFormatter.format(result.points)
  const isTimeoutNoPin =
    result.reason === 'timeout_no_pin' || result.distanceMeters === null
  const isTimeoutWithPin =
    result.reason === 'timeout_with_pin' && result.distanceMeters !== null
  const formattedDistance =
    result.distanceMeters !== null
      ? numberFormatter.format(result.distanceMeters)
      : null

  const liveAnnouncement = isTimeoutNoPin
    ? `Round ${result.roundNumber} complete. Time is up. No guess submitted. 0 of 1,000 points. Started at ${result.label}.`
    : isTimeoutWithPin
      ? `Round ${result.roundNumber} complete. Time is up. Submitted last pin. ${formattedDistance} meters away. ${formattedPoints} of 1,000 points. Started at ${result.label}.`
      : `Round ${result.roundNumber} complete. ${formattedDistance} meters away. ${formattedPoints} of 1,000 points. Started at ${result.label}.`

  return (
    <section
      className="reveal-panel surface-light"
      aria-label="Round result"
    >
      <p key={result.roundId} className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </p>
      <div className="reveal-panel__header">
        {isTimeoutNoPin ? (
          <span className="reveal-panel__badge reveal-panel__badge--critical">
            Round {result.roundNumber} · Timed out
          </span>
        ) : isTimeoutWithPin ? (
          <span className="reveal-panel__badge reveal-panel__badge--warning">
            Time’s up · Submitted last pin
          </span>
        ) : (
          <span className="reveal-panel__eyebrow">
            Round {result.roundNumber} result
          </span>
        )}
      </div>

      <h2 className="reveal-panel__lead">
        {isTimeoutNoPin ? (
          <>Time’s up · No guess · 0 / 1,000 points</>
        ) : (
          <>
            {formattedDistance} m away · {formattedPoints} / 1,000 points
          </>
        )}
      </h2>

      <div className="reveal-panel__place">
        <span className="reveal-panel__place-label">Started at</span>
        <p className="reveal-panel__place-name">{result.label}</p>
      </div>

      <div className="reveal-panel__legend" aria-label="Map marker legend">
        {result.guessPoint !== null ? (
          <span className="reveal-panel__legend-item">
            <span
              className="reveal-panel__marker reveal-panel__marker--you"
              aria-hidden="true"
            />
            You
          </span>
        ) : null}
        <span className="reveal-panel__legend-item">
          <span
            className="reveal-panel__marker reveal-panel__marker--start"
            aria-hidden="true"
          />
          Start
        </span>
      </div>

      {result.revealNote ? (
        <p className="reveal-panel__note">{result.revealNote}</p>
      ) : null}

      {assetCredit ? (
        <p className="reveal-panel__credit">
          Photo: {assetCredit.creator} ·{' '}
          {assetCredit.licenseUrl ? (
            <a
              href={assetCredit.licenseUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {assetCredit.license}
            </a>
          ) : (
            assetCredit.license
          )}{' '}
          ·{' '}
          <a
            href={assetCredit.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Source
          </a>
        </p>
      ) : null}

      <button
        ref={advanceButtonRef}
        type="button"
        className="btn-primary reveal-panel__advance"
        onClick={onAdvance}
      >
        {isLastRound ? 'See results' : 'Next round'}
      </button>
    </section>
  )
}
