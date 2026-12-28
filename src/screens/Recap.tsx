import { useEffect, useRef, useState } from 'react'
import type { RecapProps, RoundResult } from '../contracts'
import { CampusMap } from '../map'
import { Brand } from './Brand'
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
  onReplay,
}: RecapProps) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [mapFailed, setMapFailed] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const selected = results[selectedIndex]
  const photo = photosByRound[selected.roundId]

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <main className="recap-screen" aria-label="Final results">
      <div className="recap-header__brand"><Brand /></div>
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

      <aside className="recap-story" aria-label="Selected location">
        {photo && (
          <img
            key={photo.id}
            src={photo.url}
            alt={photo.alt}
            onError={(event) => { event.currentTarget.hidden = true }}
          />
        )}
        <div>
          <h2>{selected.label}</h2>
          {selected.revealNote && <p>{selected.revealNote}</p>}
          {photo && <p><em>Photo by {photo.credit.creator}</em></p>}
        </div>
      </aside>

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
            <div style={{ width: `${100 * totalScore / maxScore}%` }} />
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

        <div className="recap-actions">
          <button
            type="button"
            className="cow-action recap-actions__replay"
            onClick={onReplay}
          >
            Play again
          </button>
        </div>

        <section
          className="recap-credits-section"
          aria-label="Photo and map credits"
        >
          <details className="recap-credits">
            <summary className="recap-credits__summary">
              Credits &amp; attributions
            </summary>
            <div className="recap-credits__body">
              {credits.length > 0 ? (
                <ul className="recap-credits__list">
                  {credits.map((entry) => (
                    <li key={entry.id} className="recap-credits__item">
                      <span className="recap-credits__label">
                        {entry.label}
                      </span>
                      <span className="recap-credits__meta">
                        {entry.credit.creator} ·{' '}
                        {entry.credit.licenseUrl ? (
                          <a
                            href={entry.credit.licenseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {entry.credit.license}
                          </a>
                        ) : (
                          entry.credit.license
                        )}{' '}
                        ·{' '}
                        <a
                          href={entry.credit.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Source
                        </a>{' '}
                        · {entry.credit.edits} · Verified{' '}
                        {entry.credit.verifiedAt}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="recap-credits__map-note">
                Map data © OpenStreetMap contributors (ODbL).
              </p>
            </div>
          </details>
        </section>
      </div>
    </main>
  )
}
