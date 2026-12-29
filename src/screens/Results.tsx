import { useEffect, useRef, useState } from 'react'
import type { RecapProps } from '../contracts'
import { Recap } from './Recap'
import './results.css'

const format = (value: number) => Math.round(value).toLocaleString('en-US')

// Isolated preview fixture. Each entry counts games in a 200-point interval.
const bins = [0, 0, 1, 1, 1, 2, 3, 4, 6, 9, 12, 17, 21, 25, 29, 32, 31, 28, 25, 21, 16, 11, 7, 4, 2]
const count = bins.reduce((sum, n) => sum + n, 0)
const midpoint = (i: number) => 200 * i + 100
const mean = bins.reduce((sum, n, i) => sum + n * midpoint(i), 0) / count
const deviation = Math.sqrt(bins.reduce((sum, n, i) => sum + n * (midpoint(i) - mean) ** 2, 0) / count)
const example = { bins, mean: Math.round(mean), deviation, count }

function Distribution({ score, stats }: { score: number; stats: typeof example }) {
  const { bins, mean, deviation, count } = stats
  const peak = Math.max(...bins, 1)
  const selected = Math.min(Math.floor(score / 5000 * bins.length), bins.length - 1)
  const interval = 1000 / bins.length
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
          aria-label={`Sample score distribution. You scored ${format(score)} out of 5,000.`}>
          {bins.map((n, i) => {
            const height = Math.max(i === selected ? 4 : 0, 135 * n / peak)
            return <rect key={i} x={interval * i + 3} width={interval - 6} y={150 - height}
              height={height} fill={i === selected ? '#ffce32' : '#b8d6e8'} />
          })}
          {deviation > 0 && <polyline points={curve.join(' ')} stroke="#467db2" strokeWidth="2"
            vectorEffect="non-scaling-stroke" fill="none" />}
        </svg>
        <strong style={{ left: (selected + .5) / bins.length * 100 + '%' }}>You</strong>
      </div>
      <div className="distribution-scale"><span>0</span><span>2,500</span><span>5,000</span></div>
    </section>
  )
}

export function Results({ onReplay, ...game }: RecapProps) {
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
        <button className="results-replay" onClick={onReplay}>Play again</button>
        <p role="status">{message}</p>
      </footer>
    </main>
  )
}
