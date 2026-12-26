import { useEffect, useRef, useState } from 'react'
import type { AppError, GameHudProps } from '../contracts'
import { CompassMark } from './CompassMark'

const DEFAULT_FALLBACK_MESSAGE =
  '360° unavailable. You can still guess from this photo.'

function formatCountdown(remainingSeconds: number | null): string {
  if (remainingSeconds === null) {
    return '—:—'
  }
  const clamped = Math.max(0, Math.ceil(remainingSeconds))
  const minutes = Math.floor(clamped / 60)
  const seconds = clamped % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function getErrorHeading(error: AppError): string {
  switch (error.code) {
    case 'map_load':
      return 'Couldn’t load the campus map'
    case 'asset_load':
      return 'Couldn’t load this scene'
    case 'timeout_load':
      return 'This round took too long to load'
    case 'catalog_load':
      return 'Couldn’t load game data'
    case 'scene_fallback':
      return '360° view unavailable'
  }
}

export function GameHud({
  roundNumber,
  totalRounds,
  remainingSeconds,
  isWarning,
  isCritical,
  phase,
  isWalk,
  isFallback,
  canResetScene,
  hasPin,
  mapExpanded,
  canSubmit,
  fallbackMessage,
  stepError,
  pinFeedback,
  error,
  onSubmit,
  onResetView,
  onToggleMapExpanded,
  onRetry,
  expandButtonRef,
}: GameHudProps) {
  const [politeAnnouncement, setPoliteAnnouncement] = useState('')
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState('')

  const announcedRef = useRef<{
    roundNumber: number
    warned: boolean
    critical: boolean
  }>({ roundNumber, warned: false, critical: false })

  const retryButtonRef = useRef<HTMLButtonElement | null>(null)
  const errorHeadingRef = useRef<HTMLHeadingElement | null>(null)
  const prevErrorRef = useRef<AppError | null>(null)

  useEffect(() => {
    if (
      announcedRef.current.roundNumber !== roundNumber ||
      phase === 'loading'
    ) {
      announcedRef.current = {
        roundNumber,
        warned: false,
        critical: false,
      }
      setPoliteAnnouncement('')
      setAssertiveAnnouncement('')
    }

    if (phase !== 'guessing') {
      return
    }

    if (isCritical && !announcedRef.current.critical) {
      announcedRef.current.critical = true
      announcedRef.current.warned = true
      setAssertiveAnnouncement('10 seconds remaining.')
      return
    }

    if (isWarning && !isCritical && !announcedRef.current.warned) {
      announcedRef.current.warned = true
      setPoliteAnnouncement('30 seconds remaining.')
    }
  }, [roundNumber, phase, isWarning, isCritical])

  useEffect(() => {
    if (error && error !== prevErrorRef.current) {
      if (error.retryable && retryButtonRef.current) {
        retryButtonRef.current.focus()
      } else if (errorHeadingRef.current) {
        errorHeadingRef.current.focus()
      }
    }
    prevErrorRef.current = error
  }, [error])

  const formattedTime = formatCountdown(remainingSeconds)
  const isGuessing = phase === 'guessing'
  const isLoading = phase === 'loading'
  const isRevealed = phase === 'revealed'
  const showWarningStyle = isGuessing && isWarning && !isCritical
  const showCriticalStyle = isGuessing && isCritical
  const submitEnabled = isGuessing && canSubmit && hasPin && error === null
  const activeFallbackMessage =
    fallbackMessage ?? (isFallback ? DEFAULT_FALLBACK_MESSAGE : null)

  const timerPillClasses = [
    'timer-pill',
    showWarningStyle ? 'timer-pill--warning' : '',
    showCriticalStyle ? 'timer-pill--critical' : '',
    isRevealed ? 'timer-pill--stopped' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const timerAriaLabel = isLoading
    ? 'Timer starts when ready'
    : isRevealed
      ? `Timer stopped at ${formattedTime}`
      : `${formattedTime} remaining`

  return (
    <div
      className="game-hud"
      data-phase={phase}
      data-expanded={mapExpanded ? 'true' : 'false'}
    >
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {politeAnnouncement}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {assertiveAnnouncement}
      </div>

      {/* Top status bar */}
      <header className="game-hud__header" aria-label="Game status">
        <div className="game-hud__brand">
          <CompassMark size={28} className="game-hud__mark" />
          <span className="game-hud__wordmark">AggieGuessr</span>
        </div>

        <div className={timerPillClasses}>
          <span className="timer-pill__round">
            Round {roundNumber} of {totalRounds}
          </span>
          <span className="timer-pill__divider" aria-hidden="true" />
          <span className="timer-pill__time" aria-label={timerAriaLabel}>
            {showWarningStyle || showCriticalStyle ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M10 3L18 17H2L10 3Z"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />
                <path
                  d="M10 8V11.5M10 14.25H10.01"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  cx="10"
                  cy="10"
                  r="7.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                />
                <path
                  d="M10 5.75V10L12.75 11.75"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            <span>{formattedTime}</span>
          </span>
          {isRevealed ? (
            <span className="timer-pill__status">Stopped</span>
          ) : null}
        </div>
      </header>

      {/* Non-blocking degradation notice (fallback photo) */}
      {activeFallbackMessage ? (
        <div
          className="game-hud__top-notices"
          aria-label="Scene notices"
        >
          <div className="notice-banner notice-banner--warning surface-light" role="status">
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="10"
                cy="10"
                r="8"
                stroke="currentColor"
                strokeWidth="1.75"
              />
              <path
                d="M10 6.5V10.5M10 13.5H10.01"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
            <span>{activeFallbackMessage}</span>
          </div>
        </div>
      ) : null}

      {/* Loading status overlay (scene & map stay mounted behind) */}
      {isLoading && error === null ? (
        <div className="loading-overlay" role="status" aria-live="polite">
          <div className="loading-card">
            <div className="loading-spinner" aria-hidden="true" />
            <div className="loading-card__copy">
              <p className="loading-card__round">
                Round {roundNumber} of {totalRounds}
              </p>
              <p className="loading-card__message">
                Loading photo and campus map…
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Map expand / collapse toggle (always reachable, keeps expandButtonRef) */}
      <button
        ref={expandButtonRef}
        type="button"
        className="btn-hud game-hud__expand-btn"
        onClick={onToggleMapExpanded}
        aria-expanded={mapExpanded}
        aria-label={mapExpanded ? 'Collapse map, Escape' : 'Expand map'}
      >
        {mapExpanded ? (
          <>
            <svg
              width="16"
              height="16"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 4H16V8M16 4L11.5 8.5M8 16H4V12M4 16L8.5 11.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                transform="rotate(180 10 10)"
              />
            </svg>
            <span>Collapse map</span>
            <kbd className="game-hud__kbd">Esc</kbd>
          </>
        ) : (
          <>
            <svg
              width="16"
              height="16"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 4H16V8M16 4L11.5 8.5M8 16H4V12M4 16L8.5 11.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Expand map</span>
          </>
        )}
      </button>

      {/* Bottom-left quiet frosted scene controls */}
      {!mapExpanded ? (
        <div
          className="game-hud__scene-controls"
          role="group"
          aria-label="Scene controls"
        >
          {stepError ? (
            <div
              className="notice-banner notice-banner--warning surface-light game-hud__step-error"
              role="status"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M10 3L18 17H2L10 3Z"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />
                <path
                  d="M10 8V11.5M10 14.25H10.01"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
              </svg>
              <span>{stepError}</span>
            </div>
          ) : null}

          {isWalk && !isFallback && isGuessing ? (
            <div className="scene-hint-chip">
              <span className="scene-hint-chip__badge">360° view</span>
              <span>Explore nearby. Guess your starting spot.</span>
            </div>
          ) : null}

          <button
            type="button"
            className="btn-hud game-hud__reset-btn"
            onClick={onResetView}
            disabled={!canResetScene || isLoading}
          >
            {isWalk && !isFallback ? (
              <>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M4 10H16M4 10L8 6M4 10L8 14"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>Back to start</span>
              </>
            ) : (
              <>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="10"
                    cy="10"
                    r="5.5"
                    stroke="currentColor"
                    strokeWidth="1.75"
                  />
                  <path
                    d="M10 2V4.5M10 15.5V18M2 10H4.5M15.5 10H18"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                  />
                </svg>
                <span>Reset view</span>
              </>
            )}
          </button>
        </div>
      ) : null}

      {/* Lower-right dock actions: prompt card + Submit guess */}
      {!isRevealed ? (
        <div className="game-hud__dock-actions">
          <div className="prompt-card surface-light">
            <p className="prompt-card__title">Pin where you started</p>
            {pinFeedback ? (
              <p className="prompt-card__feedback" role="status">
                {pinFeedback}
              </p>
            ) : isGuessing && hasPin ? (
              <p className="prompt-card__hint">
                Pin placed · Click map to adjust
              </p>
            ) : isGuessing ? (
              <p className="prompt-card__hint">
                Click or tap the map to place a pin
              </p>
            ) : null}
          </div>

          <button
            type="button"
            className="btn-primary game-hud__submit-btn"
            onClick={onSubmit}
            disabled={!submitEnabled}
            title={
              !hasPin && isGuessing
                ? 'Place a pin on the map to submit'
                : undefined
            }
          >
            Submit guess
          </button>
        </div>
      ) : null}

      {/* Blocking recoverable error banner */}
      {error !== null ? (
        <div
          className="error-banner surface-light"
          role="alert"
          aria-labelledby="game-error-heading"
        >
          <svg
            className="error-banner__icon"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="12"
              r="9.5"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M12 7.5V13M12 16.5H12.01"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <div className="error-banner__body">
            <h2
              id="game-error-heading"
              ref={errorHeadingRef}
              className="error-banner__title"
              tabIndex={-1}
            >
              {getErrorHeading(error)}
            </h2>
            <p className="error-banner__message">{error.message}</p>
            {error.retryable ? (
              <div className="error-banner__actions">
                <button
                  ref={retryButtonRef}
                  type="button"
                  className="btn-primary error-banner__retry"
                  onClick={onRetry}
                >
                  Retry
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
