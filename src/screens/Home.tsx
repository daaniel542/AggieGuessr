import type { HomeProps } from '../contracts'
import { useRef } from 'react'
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

export function Home({
  coverImageUrl,
  coverImageAlt,
  coverCredit,
  roundCount,
  roundDurationSeconds,
  onStart,
  loadError = null,
  onRetry,
}: HomeProps) {
  const help = useRef<HTMLDialogElement>(null)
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
      <header className="home-header">
        <Brand />
        <button type="button" onClick={() => help.current?.showModal()}>How to play</button>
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
        <p>Look around the scene. In a 360° walk, remember where you started.</p>
        <p>Drop a pin on the campus map at the starting spot. You can expand or hide the map while you look around. You can move it until you submit. When time runs out, your last pin counts.</p>
        <p>Get within 20 meters for 1,000 points. A round without a pin scores zero.</p>
        <form method="dialog"><button className="btn-primary">Got it</button></form>
      </dialog>
      <div className="home-screen__content">
        <h1>How well do you<br /> know Davis?</h1>
        <p>{rulesLine}</p>
        <button type="button" className="cow-action home-screen__cta" onClick={onStart} disabled={hasLoadError}>
          Start game
        </button>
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
      {coverCredit && <PhotoInfo credit={coverCredit} />}
    </main>
  )
}
