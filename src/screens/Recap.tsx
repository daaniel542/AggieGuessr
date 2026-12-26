import type { RecapProps } from '../contracts'
import { CompassMark } from './CompassMark'

const numberFormatter = new Intl.NumberFormat('en-US')

export function Recap({
  results,
  totalScore,
  maxScore,
  credits,
  onReplay,
}: RecapProps) {
  const formattedTotal = numberFormatter.format(totalScore)
  const formattedMax = numberFormatter.format(maxScore)
  const roundCountText =
    results.length === 1
      ? '1 round completed'
      : `${results.length} rounds completed`

  return (
    <main className="recap-screen" aria-label="Final results">
      <div className="recap-screen__inner">
        <header className="recap-header">
          <div className="recap-header__brand">
            <CompassMark size={28} className="recap-header__mark" />
            <span className="recap-header__wordmark">AggieGuessr</span>
          </div>
          <p className="recap-header__eyebrow">Run complete</p>
        </header>

        <section className="recap-score" aria-label="Total score">
          <p className="recap-score__label">Total score</p>
          <h1 className="recap-score__value">
            {formattedTotal}{' '}
            <span className="recap-score__max">/ {formattedMax}</span>
          </h1>
          <p className="recap-score__subtitle">{roundCountText}</p>
        </section>

        <div className="recap-card surface-light">
          <div className="recap-table-wrap">
            <table className="recap-table" aria-label="Round results">
              <thead>
                <tr>
                  <th scope="col">Round</th>
                  <th scope="col">Starting place</th>
                  <th scope="col">Distance</th>
                  <th scope="col" className="recap-table__num">
                    Points
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.map((result) => {
                  const isNoGuess =
                    result.distanceMeters === null ||
                    result.reason === 'timeout_no_pin'
                  const isTimeoutWithPin =
                    result.reason === 'timeout_with_pin' && !isNoGuess

                  return (
                    <tr key={result.roundId}>
                      <td className="recap-table__round">
                        {result.roundNumber}
                      </td>
                      <td>
                        <div className="recap-table__place">
                          <span className="recap-table__place-name">
                            {result.label}
                          </span>
                          <span className="recap-table__tag">
                            {result.kind === 'walk' ? '360° walk' : 'Photo'}
                          </span>
                        </div>
                      </td>
                      <td className="recap-table__distance">
                        {isNoGuess ? (
                          <span className="recap-table__no-guess">No guess</span>
                        ) : (
                          <>
                            <span>
                              {numberFormatter.format(result.distanceMeters!)} m
                            </span>
                            {isTimeoutWithPin ? (
                              <span className="recap-table__timeout-note">
                                (time’s up)
                              </span>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td className="recap-table__num recap-table__points">
                        {numberFormatter.format(result.points)} pts
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    Total
                  </th>
                  <td className="recap-table__num recap-table__total">
                    {formattedTotal} / {formattedMax}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="recap-actions">
          <button
            type="button"
            className="btn-primary recap-actions__replay"
            onClick={onReplay}
          >
            Play again
          </button>
        </div>

        <section
          className="recap-credits-section"
          aria-label="Photo and map credits"
        >
          <details className="recap-credits" open>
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
