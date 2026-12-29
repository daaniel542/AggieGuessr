import { useEffect, useRef, useState } from 'react'
import type { RecapProps, RoundResult } from '../contracts'
import { CampusMap } from '../map'
import { PhotoInfo } from './PhotoInfo'
import './recap.css'

const numberFormatter = new Intl.NumberFormat('en-US')

function describeDistance(result: RoundResult) {
  return result.distanceMeters === null
    ? 'No guess'
    : `${numberFormatter.format(result.distanceMeters)} m`
}

export function Recap({
  bounds,
  photosByRound,
  results,
  totalScore,
  maxScore,
  credits,
  initialIndex,
  onBack,
}: RecapProps & { initialIndex: number; onBack: () => void }) {
  const [selectedIndex, setSelectedIndex] = useState(initialIndex)
  const [mapFailed, setMapFailed] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const preview = useRef<HTMLDialogElement>(null)
  const selected = results[selectedIndex]
  const photo = photosByRound[selected.roundId]

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <main className="recap-screen" aria-label="Final results">
      <div className="recap-map">
        {mapFailed ? (
          <div role="alert" className="recap-map__error">
            Unable to load the campus map.
            <button type="button" onClick={() => setMapFailed(false)}>Retry map</button>
          </div>
        ) : (
          <CampusMap
            phase="recap"
            bounds={bounds}
            expanded
            roundToken={0}
            revealResult={selected}
            guessPoint={null}
            onToggleExpanded={() => {}}
            onPinChange={() => {}}
            onReady={() => {}}
            onError={() => setMapFailed(true)}
          />
        )}
      </div>

      {photo && (
        <dialog
          className="recap-preview"
          ref={preview}
          aria-label={selected.label}
          onClick={(event) => {
            if (event.target === event.currentTarget) event.currentTarget.close()
          }}
        >
          <form method="dialog"><button aria-label="Close">×</button></form>
          <img src={photo.url} alt={photo.alt} />
        </dialog>
      )}

      <div className="recap-panel">
        <section className="recap-score" aria-label="Total score">
          <h1 ref={titleRef} tabIndex={-1}>
            Final score
            <span className="recap-score__value">
              {numberFormatter.format(totalScore)}{' '}
              <span className="recap-score__max">/ {numberFormatter.format(maxScore)} pts</span>
            </span>
          </h1>
          <div className="recap-score__track" aria-hidden="true">
            <div style={{ width: `${maxScore > 0 ? (100 * totalScore) / maxScore : 0}%` }} />
          </div>
        </section>

        <section className="recap-review" aria-label="Review a round">
          <h2>{results.length > 1 ? 'Review a round' : 'Round result'}</h2>
          <p className="sr-only" role="status">
            Round {selected.roundNumber}, {selected.label}, {describeDistance(selected)},
            {' '}{numberFormatter.format(selected.points)} points.
          </p>
          <table className="recap-table" aria-label="Round results">
            <thead className="sr-only">
              <tr>
                <th scope="col">Round</th>
                <th scope="col">Starting place</th>
                <th scope="col">Distance</th>
                <th scope="col">Points</th>
              </tr>
            </thead>
            <tbody>
              {results.map((result, index) => (
                <tr key={result.roundId} data-selected={index === selectedIndex}>
                  <td>{result.roundNumber}</td>
                  <th scope="row">
                    <button
                      type="button"
                      aria-pressed={index === selectedIndex}
                      onClick={() => setSelectedIndex(index)}
                    >
                      {result.label}
                    </button>
                    {result.kind === 'walk' && <small>360° walk</small>}
                    {result.reason === 'timeout_with_pin' && <small>(time’s up)</small>}
                  </th>
                  <td>{describeDistance(result)}</td>
                  <td>{numberFormatter.format(result.points)} pts</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="recap-story" aria-label="Selected location">
          {photo && (
            <button
              className="recap-thumbnail"
              type="button"
              key={photo.id}
              aria-label={`Enlarge ${selected.label}`}
              aria-haspopup="dialog"
              onClick={() => preview.current?.showModal()}
            >
              <img
                src={photo.url}
                alt={photo.alt}
                onError={(event) => { event.currentTarget.parentElement!.hidden = true }}
              />
            </button>
          )}
          <div className="recap-story__copy">
            <h2>{selected.label}</h2>
            {selected.revealNote && <p>{selected.revealNote}</p>}
          </div>
          {photo && (
            <PhotoInfo
              credit={photo.credit}
              panoramas={credits.filter((entry) => entry.roundId === selected.roundId && entry.id !== photo.id)}
            />
          )}
        </section>

        <div className="recap-actions">
          <button
            type="button"
            className="cow-action recap-actions__replay"
            onClick={onBack}
          >
            Back to results
          </button>
        </div>
      </div>
    </main>
  )
}
