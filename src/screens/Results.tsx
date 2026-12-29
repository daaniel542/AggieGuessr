import { useEffect, useRef, useState } from 'react'
import type { RecapProps } from '../contracts'
import { Recap } from './Recap'
import './results.css'

const format = (value: number) => Math.round(value).toLocaleString('en-US')

// Local design preview only. Live statistics come from the daily completion response.
const example = { mean: 3200, deviation: 650, count: 312 }

function Distribution({ score, stats }: { score: number; stats: typeof example }) {
  const { mean, deviation, count } = stats
  const curve = Array.from({ length: 201 }, (_, i) => {
    const z = (25 * i - mean) / deviation
    return [5 * i, 150 - 145 * Math.exp(-0.5 * z * z)].join(',')
  })
  return (
    <section className="distribution" aria-label="Sample statistics">
      <h2>Today’s scores</h2>
      <p>Sample data · {format(count)} games · Average {format(mean)} · Std. dev. {format(deviation)}</p>
      <div className="distribution-plot">
        <svg viewBox="0 0 1000 150" preserveAspectRatio="none" role="img"
          aria-label={`Fitted normal curve for sample scores. You scored ${format(score)} out of 5,000.`}>
          <path d={`M0 150 L${curve.join(' ')} L1000 150 Z`} fill="#dcebf3" />
          <polyline points={curve.join(' ')} stroke="#467db2" strokeWidth="2"
            vectorEffect="non-scaling-stroke" fill="none" />
          <path d={`M${mean / 5} 6 V150`} stroke="#5b6c82" strokeDasharray="4 4" />
          <path d={`M${score / 5} 0 V150`} stroke="#e7a907" strokeWidth="4" vectorEffect="non-scaling-stroke" />
        </svg>
        <strong style={{ left: `clamp(1rem, ${score / 50}%, calc(100% - 1rem))` }}>You</strong>
      </div>
      <div className="distribution-scale"><span>0</span><span>2,500</span><span>5,000</span></div>
    </section>
  )
}

export function Results(game: RecapProps) {
  const { results, totalScore, maxScore, photosByRound } = game
  const [review, setReview] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const lastIndex = useRef(-1)
  useEffect(() => {
    if (review === null) (buttons.current[lastIndex.current] ?? title.current)?.focus({ preventScroll: true })
  }, [review])

  if (review !== null) {
    return <Recap {...game} initialIndex={review} onBack={() => setReview(null)} />
  }

  async function share() {
    const text = `AggieGuessr · ${format(totalScore)} / ${format(maxScore)} points\n${results.map(r => format(r.points)).join(' · ')}`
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

  const difference = totalScore - example.mean
  return (
    <main className="results" aria-label="Final results">
      {maxScore === 5000 && <Distribution score={totalScore} stats={example} />}
      <section className="results-total">
        <h1 tabIndex={-1} ref={title}>
          <span className="sr-only">Final score </span>{format(totalScore)} <small>/ {format(maxScore)} pts</small>
        </h1>
        {maxScore === 5000 && <p>{difference === 0 ? 'Right at the sample average' :
          `${format(Math.abs(difference))} points ${difference > 0 ? 'above' : 'below'} the sample average`}</p>}
      </section>
      <section className="results-gallery" aria-label="Review a round">
        {results.map((round, i) => {
          const photo = photosByRound[round.roundId]
          return (
            <button key={round.roundId} ref={node => { buttons.current[i] = node }}
              onClick={() => { lastIndex.current = i; setReview(i) }}>
              {photo && <img src={photo.url} alt="" />}
              <strong>{round.label}</strong>
              <span>{format(round.points)} pts · {round.distanceMeters === null ? 'No guess' : format(round.distanceMeters) + ' m'}</span>
            </button>
          )
        })}
      </section>
      <footer>
        <button className="cow-action" onClick={share}>Share results</button>
        <small>Next challenge at midnight Pacific time</small>
        <p role="status">{message}</p>
      </footer>
    </main>
  )
}
