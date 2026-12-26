import type { HomeProps } from '../contracts'
import { CompassMark } from './CompassMark'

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
  return `${roundPart} · ${durationPart}${eachSuffix} · Pin where you started.`
}

/**
 * Accepts Partial<HomeProps> temporarily so unmodified src/main.tsx (<Home />)
 * continues to type-check. Full HomeProps are assignable without changes.
 */
export function Home({
  coverImageUrl = '',
  coverImageAlt = 'UC Davis campus view',
  roundCount = 5,
  roundDurationSeconds = 120,
  onStart = () => {},
  loadError = null,
  onRetry,
}: Partial<HomeProps> = {}) {
  const rulesLine = formatRulesLine(roundCount, roundDurationSeconds)
  const hasLoadError = Boolean(loadError)

  return (
    <main className="home-screen" aria-label="AggieGuessr welcome">
      {coverImageUrl ? (
        <img
          className="home-screen__bg"
          src={coverImageUrl}
          alt={coverImageAlt}
        />
      ) : null}
      <div className="home-screen__scrim" aria-hidden="true" />

      <div className="home-screen__content">
        <div className="home-screen__brand">
          <CompassMark size={36} className="home-screen__mark" />
          <span className="home-screen__wordmark">AggieGuessr</span>
        </div>

        <h1 className="home-screen__title">AggieGuessr</h1>
        <p className="home-screen__tagline">How well do you know UC Davis?</p>
        <p className="home-screen__rules">{rulesLine}</p>

        <div className="home-screen__actions">
          <button
            type="button"
            className="btn-primary home-screen__cta"
            onClick={onStart}
            disabled={hasLoadError}
          >
            <span>Start game</span>
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4.5 10H15.5M15.5 10L11 5.5M15.5 10L11 14.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>

        {hasLoadError ? (
          <div
            className="home-screen__error surface-light"
            role="alert"
          >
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
    </main>
  )
}
