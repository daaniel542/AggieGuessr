import { useEffect, useRef, useState } from 'react'
import { MAX_TOTAL_SCORE } from '../../shared/daily'
import type { RecapProps } from '../contracts'
import { Recap } from './Recap'
import {
  buildDistributionAriaLabel,
  buildFittedCurveSamples,
  classifyDistributionState,
  formatDifferenceLabel,
  formatResetNotice,
  formatShareText,
  formatStatsUpdatedTime,
  type DistributionModel,
} from './resultsMath'
import './results.css'

const format = (value: number) => Math.round(value).toLocaleString('en-US')

const SVG_WIDTH = 1000
const SVG_HEIGHT = 150
const CURVE_MAX_HEIGHT = 144

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function gameWord(count: number): string {
  return Math.round(count) === 1 ? 'game' : 'games'
}

function toSvgX(scoreValue: number): number {
  return (clamp(scoreValue, 0, MAX_TOTAL_SCORE) / MAX_TOTAL_SCORE) * SVG_WIDTH
}

function formatSummaryPrefix(model: { isSample: boolean; isCached: boolean }): string {
  if (model.isSample) return 'Sample data · '
  if (model.isCached) return 'Cached snapshot · '
  return ''
}

function Distribution({
  score,
  maxScore,
  model,
  onRetryStats,
}: {
  score: number
  maxScore: number
  model: DistributionModel
  onRetryStats?: () => void
}) {
  const heading = model.isSample ? 'Sample scores' : 'Today’s scores'
  const sectionLabel = model.isSample ? 'Sample statistics' : 'Today’s score statistics'

  if (model.kind === 'unavailable') {
    const message =
      model.reason === 'loading'
        ? 'Loading today’s scores…'
        : model.reason === 'unavailable'
          ? 'Today’s scores are temporarily unavailable.'
          : 'No completed games yet. Check back soon.'

    return (
      <section className="distribution distribution--unavailable" aria-label={sectionLabel}>
        <h2>{heading}</h2>
        <div className="distribution-empty">
          <p>{message}</p>
          {onRetryStats && model.reason !== 'loading' && (
            <button type="button" className="results-retry" onClick={onRetryStats}>
              Retry
            </button>
          )}
        </div>
      </section>
    )
  }

  const cachedStamp =
    model.isCached && model.updatedAtMs !== null
      ? `Last updated ${formatStatsUpdatedTime(model.updatedAtMs)}`
      : null

  if (model.kind === 'early') {
    return (
      <section className="distribution distribution--early" aria-label={sectionLabel}>
        <h2>{heading}</h2>
        <p>
          {formatSummaryPrefix(model)}
          {format(model.count)} {gameWord(model.count)} · Average {format(model.mean)}
        </p>
        <p className="distribution-note">Early results · curve appears after 10 games</p>
        {(cachedStamp || model.isRefreshing) && (
          <p className="distribution-meta">
            {model.isRefreshing ? 'Updating…' : cachedStamp}
            {model.isCached && onRetryStats && (
              <>
                {' · '}
                <button type="button" className="results-retry" onClick={onRetryStats}>
                  Retry
                </button>
              </>
            )}
          </p>
        )}
        {!cachedStamp && model.isCached && onRetryStats && (
          <p className="distribution-meta">
            <button type="button" className="results-retry" onClick={onRetryStats}>
              Retry
            </button>
          </p>
        )}
      </section>
    )
  }

  const playerX = toSvgX(score)
  const meanX = toSvgX(model.mean)
  const youLeft = `clamp(1rem, ${(clamp(score, 0, MAX_TOTAL_SCORE) / MAX_TOTAL_SCORE) * 100}%, calc(100% - 1rem))`
  const ariaLabel = buildDistributionAriaLabel(score, model, maxScore)

  if (model.kind === 'zero-spread') {
    return (
      <section className="distribution distribution--flat" aria-label={sectionLabel}>
        <h2>{heading}</h2>
        <p>
          {formatSummaryPrefix(model)}
          {format(model.count)} {gameWord(model.count)} · Average {format(model.mean)} · Std. dev. 0
        </p>
        {(cachedStamp || model.isRefreshing) && (
          <p className="distribution-meta">
            {model.isRefreshing ? 'Updating…' : cachedStamp}
            {model.isCached && onRetryStats && (
              <>
                {' · '}
                <button type="button" className="results-retry" onClick={onRetryStats}>
                  Retry
                </button>
              </>
            )}
          </p>
        )}
        <div className="distribution-plot distribution-plot--flat">
          <svg
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={ariaLabel}
          >
            <path d={`M0 ${SVG_HEIGHT - 1} H${SVG_WIDTH}`} stroke="#dcebf3" strokeWidth="2" />
            <path d={`M${meanX} 18 V${SVG_HEIGHT}`} stroke="#467db2" strokeWidth="3" vectorEffect="non-scaling-stroke" />
            <path d={`M${playerX} 0 V${SVG_HEIGHT}`} stroke="#e7a907" strokeWidth="4" vectorEffect="non-scaling-stroke" />
          </svg>
          <strong style={{ left: youLeft }}>You</strong>
        </div>
        <div className="distribution-scale"><span>0</span><span>2,500</span><span>5,000</span></div>
      </section>
    )
  }

  const samples = buildFittedCurveSamples(model.mean, model.standardDeviation)
  const curvePoints = samples.map((point) =>
    `${toSvgX(point.x)},${SVG_HEIGHT - CURVE_MAX_HEIGHT * point.y}`,
  )

  return (
    <section className="distribution" aria-label={sectionLabel}>
      <h2>{heading}</h2>
      <p>
        {formatSummaryPrefix(model)}
        {format(model.count)} {gameWord(model.count)} · Average {format(model.mean)} · Std. dev. {format(model.standardDeviation)}
      </p>
      {(cachedStamp || model.isRefreshing) && (
        <p className="distribution-meta">
          {model.isRefreshing ? 'Updating…' : cachedStamp}
          {model.isCached && onRetryStats && (
            <>
              {' · '}
              <button type="button" className="results-retry" onClick={onRetryStats}>
                Retry
              </button>
            </>
          )}
        </p>
      )}
      <div className="distribution-plot">
        <svg
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
        >
          <path d={`M0 ${SVG_HEIGHT} L${curvePoints.join(' ')} L${SVG_WIDTH} ${SVG_HEIGHT} Z`} fill="#dcebf3" />
          <polyline
            points={curvePoints.join(' ')}
            stroke="#467db2"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            fill="none"
          />
          <path d={`M${meanX} 6 V${SVG_HEIGHT}`} stroke="#5b6c82" strokeDasharray="4 4" />
          <path d={`M${playerX} 0 V${SVG_HEIGHT}`} stroke="#e7a907" strokeWidth="4" vectorEffect="non-scaling-stroke" />
        </svg>
        <strong style={{ left: youLeft }}>You</strong>
      </div>
      <div className="distribution-scale"><span>0</span><span>2,500</span><span>5,000</span></div>
    </section>
  )
}

export function Results(game: RecapProps) {
  const {
    results,
    totalScore,
    maxScore,
    photosByRound,
    stats,
    statsState,
    statsUpdatedAtMs,
    resetAtMs,
    day,
    onRetryStats,
  } = game
  const [review, setReview] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const lastIndex = useRef(-1)

  useEffect(() => {
    if (review === null) {
      ;(buttons.current[lastIndex.current] ?? title.current)?.focus({ preventScroll: true })
    }
  }, [review])

  if (review !== null) {
    return <Recap {...game} initialIndex={review} onBack={() => setReview(null)} />
  }

  async function share() {
    const text = formatShareText({ totalScore, maxScore, results, day })
    try {
      if (navigator.share) await navigator.share({ text })
      else {
        await navigator.clipboard.writeText(text)
        setMessage('Results copied')
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setMessage(text)
    }
  }

  const showDistribution = maxScore === MAX_TOTAL_SCORE
  const model = showDistribution
    ? classifyDistributionState({ stats, statsState, statsUpdatedAtMs })
    : null
  const difference =
    model && model.kind !== 'unavailable'
      ? formatDifferenceLabel(totalScore, model.mean, {
          isSample: model.isSample,
          isCached: model.isCached,
        })
      : null

  return (
    <main className="results" aria-label="Final results">
      {model && (
        <Distribution
          score={totalScore}
          maxScore={maxScore}
          model={model}
          onRetryStats={onRetryStats}
        />
      )}
      <section className="results-total">
        <h1 tabIndex={-1} ref={title}>
          <span className="sr-only">Final score </span>
          {format(totalScore)} <small>/ {format(maxScore)} pts</small>
        </h1>
        {difference && (
          <p className="results-diff">
            {difference.direction !== 'match' && (
              <span className="results-diff__signed">{difference.signed}</span>
            )}
            {difference.direction !== 'match' ? ` · ${difference.description}` : difference.description}
          </p>
        )}
      </section>
      <section className="results-gallery" aria-label="Review a round">
        {results.map((round, i) => {
          const photo = photosByRound[round.roundId]
          return (
            <button
              type="button"
              key={round.roundId}
              ref={(node) => {
                buttons.current[i] = node
              }}
              onClick={() => {
                lastIndex.current = i
                setReview(i)
              }}
            >
              {photo && <img src={photo.url} alt="" />}
              <strong>{round.label}</strong>
              <span>
                {format(round.points)} pts ·{' '}
                {round.distanceMeters === null ? 'No guess' : `${format(round.distanceMeters)} m`}
              </span>
            </button>
          )
        })}
      </section>
      <footer>
        <button type="button" className="cow-action" onClick={share}>
          Share results
        </button>
        <small>{formatResetNotice(resetAtMs)}</small>
        <p role="status">{message}</p>
      </footer>
    </main>
  )
}
