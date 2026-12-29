import { useEffect, useRef, useState } from 'react'
import type { AppError, GameHudProps } from '../contracts'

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
  isFallback,
  hasPin,
  mapExpanded,
  mapVisible,
  onHideMap,
  canSubmit,
  fallbackMessage,
  stepError,
  pinFeedback,
  error,
  onSubmit,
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
  const splitView = isGuessing && mapVisible && !mapExpanded
  const mapLabel = isRevealed ? 'View map' : 'Show map'
  const toggleLabel = mapExpanded
    ? isRevealed ? 'View photo' : 'Split view'
    : splitView ? 'Expand map' : mapLabel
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
      data-split={splitView}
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
      {activeFallbackMessage && !mapExpanded ? (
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

      {(isGuessing || isRevealed) && (
        <button
          ref={expandButtonRef}
          type="button"
          className={`game-hud__expand-btn ${isGuessing && !mapVisible ? 'btn-primary' : 'btn-hud'}`}
          onClick={onToggleMapExpanded}
          aria-controls="round-campus-map"
          aria-expanded={mapVisible}
          aria-label={toggleLabel}
          aria-keyshortcuts={mapExpanded ? 'Escape' : undefined}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {mapExpanded ? (
              <>
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <circle cx="8" cy="9" r="1" />
                <path d="m4 18 5-5 3 3 4-5 5 6" />
              </>
            ) : (
              <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z M12 10h.01" />
            )}
          </svg>
          {toggleLabel}
          {mapExpanded && <kbd className="game-hud__kbd">Esc</kbd>}
        </button>
      )}

      {splitView && (
        <button className="btn-hud game-hud__hide-map" type="button"
          aria-controls="round-campus-map" onClick={onHideMap}>
          Hide map
        </button>
      )}

      {/* Bottom-left step error banner (SceneViewer owns zoom, Reset view, Back to start & step buttons) */}
      {!mapExpanded && stepError ? (
        <div
          className="game-hud__scene-controls"
          role="group"
          aria-label="Scene status"
        >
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
        </div>
      ) : null}

      {isGuessing && mapVisible && (
        <div className="game-hud__dock-actions">
          <span role="status" className={pinFeedback ? 'pin-feedback' : 'sr-only'}>
            {pinFeedback ?? (hasPin ? 'Pin placed. Click the map to adjust.' : '')}
          </span>
          <button
            type="button"
            className="btn-primary game-hud__submit-btn"
            onClick={onSubmit}
            disabled={!submitEnabled}
          >
            {hasPin ? 'Submit guess' : 'Tap the map to place a pin'}
          </button>
        </div>
      )}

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
