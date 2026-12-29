import { useRef } from 'react'
import {
  formatPacificResetLabel,
  WARNING_RESET_THRESHOLD_MS,
  type DailyAttemptStatus,
} from '../../shared/daily'
import type { HomeProps } from '../contracts'
import '../daily/home-daily.css'
import { Brand } from './Brand'
import { PhotoInfo } from './PhotoInfo'

function formatRulesLine(
  roundCount: number,
  roundDurationSeconds: number,
): string {
  const roundPart = roundCount === 1 ? '1 round' : `${roundCount} rounds`

  let durationPart: string
  if (roundDurationSeconds % 60 === 0) {
    const minutes = roundDurationSeconds / 60
    durationPart = minutes === 1 ? '1 minute' : `${minutes} minutes`
  } else {
    durationPart =
      roundDurationSeconds === 1
        ? '1 second'
        : `${roundDurationSeconds} seconds`
  }

  const eachSuffix = roundCount > 1 ? ' each' : ''
  return `${roundPart} · ${durationPart}${eachSuffix}`
}

function resolveCtaLabel(
  dailyStatus: DailyAttemptStatus | undefined,
  completedRounds: number,
  roundCount: number,
  isBusy: boolean,
): { label: string; disabledByState: boolean } {
  if (isBusy) {
    return { label: 'Loading daily…', disabledByState: true }
  }
  switch (dailyStatus) {
    case 'in_progress': {
      const nextRound = Math.min(roundCount, Math.max(1, completedRounds + 1))
      return { label: `Resume round ${nextRound}`, disabledByState: false }
    }
    case 'completed':
      return { label: 'View results', disabledByState: false }
    case 'expired':
      return completedRounds > 0
        ? { label: 'View summary', disabledByState: false }
        : { label: 'Day expired', disabledByState: true }
    case 'not_started':
    default:
      return { label: 'Start game', disabledByState: false }
  }
}

function formatResetCountdownMinutes(remainingMs: number): string {
  const minutes = Math.max(1, Math.ceil(remainingMs / 60_000))
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

export function Home({
  coverImageUrl,
  coverImageAlt,
  coverCredit,
  roundCount,
  roundDurationSeconds,
  onStart,
  loadError = null,
  onRetry,
  dailyStatus,
  dailyDay = null,
  resetAtMs = null,
  serverTimeMs = null,
  isBusy = false,
  completedRounds = 0,
  totalScore = null,
  maxScore = null,
  statusMessage = null,
}: HomeProps) {
  const help = useRef<HTMLDialogElement>(null)
  const rulesLine = formatRulesLine(roundCount, roundDurationSeconds)
  const hasLoadError = Boolean(loadError)

  const { label: ctaLabel, disabledByState } = resolveCtaLabel(
    dailyStatus,
    completedRounds,
    roundCount,
    isBusy,
  )

  const remainingToResetMs =
    resetAtMs !== null && serverTimeMs !== null ? resetAtMs - serverTimeMs : null
  const showResetWarning =
    remainingToResetMs !== null &&
    remainingToResetMs > 0 &&
    remainingToResetMs <= WARNING_RESET_THRESHOLD_MS &&
    dailyStatus !== 'completed'

  const resetLabel =
    resetAtMs !== null ? formatPacificResetLabel(resetAtMs) : null

  return (
    <main className="home-screen" aria-label="AggieGuessr welcome">
      {coverImageUrl ? (
        <img
          className="home-screen__bg"
          src={coverImageUrl}
          alt={coverImageAlt}
        />
      ) : null}
      <header className="home-header">
        <Brand />
        <button type="button" onClick={() => help.current?.showModal()}>
          How to play
        </button>
      </header>
      <dialog
        className="home-help"
        aria-labelledby="help-title"
        ref={help}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <h2 id="help-title">How to play</h2>
        <p>
          Everyone plays the same five UC Davis locations each day in the same
          order. Look around each scene and remember where you started in a
          360° walk.
        </p>
        <p>
          You have 2 minutes per round. Drop a pin on the campus map at the
          starting spot. You can move it until you submit, and when time runs
          out your last pin counts.
        </p>
        <p>
          Get within 20 meters for 1,000 points. A round without a pin scores
          zero. Daily challenges reset at midnight Pacific time with no replays.
        </p>
        <form method="dialog">
          <button className="btn-primary">Got it</button>
        </form>
      </dialog>
      <div className="home-screen__content">
        <h1>
          How well do you
          <br /> know Davis?
        </h1>
        <p>{rulesLine}</p>
        <button
          type="button"
          className="cow-action home-screen__cta"
          onClick={onStart}
          disabled={hasLoadError || disabledByState}
        >
          {ctaLabel}
        </button>

        {showResetWarning && remainingToResetMs !== null ? (
          <div className="home-screen__warning" role="alert">
            <span aria-hidden="true">⏱</span>
            <span>
              Less than {formatResetCountdownMinutes(remainingToResetMs)} left
              before today’s challenge resets at midnight Pacific.
            </span>
          </div>
        ) : null}

        {dailyStatus === 'completed' &&
        totalScore !== null &&
        maxScore !== null ? (
          <div className="home-screen__meta">
            <span className="home-screen__score-chip">
              Today: {totalScore.toLocaleString('en-US')} /{' '}
              {maxScore.toLocaleString('en-US')} pts
            </span>
          </div>
        ) : null}

        {statusMessage ? (
          <p className="home-screen__status" role="status">
            {statusMessage}
          </p>
        ) : null}

        {resetLabel ? (
          <div className="home-screen__meta">
            <span className="home-screen__reset">
              {dailyDay ? `Daily ${dailyDay} · ` : ''}
              Resets at {resetLabel}
            </span>
          </div>
        ) : null}

        {hasLoadError ? (
          <div className="home-screen__error surface-light" role="alert">
            <svg
              className="error-banner__icon"
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="10"
                cy="10"
                r="8.25"
                stroke="currentColor"
                strokeWidth="1.75"
              />
              <path
                d="M10 6V10.5M10 13.75H10.01"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
            <div className="home-screen__error-body">
              <p className="home-screen__error-text">{loadError}</p>
              {onRetry ? (
                <button
                  type="button"
                  className="btn-primary home-screen__retry"
                  onClick={onRetry}
                >
                  Retry
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {coverCredit && <PhotoInfo credit={coverCredit} />}
    </main>
  )
}
