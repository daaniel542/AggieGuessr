import { useRef } from 'react'
import type { Credit, CreditEntry } from '../contracts'
import './photo-info.css'

function License({ credit }: { credit: Credit }) {
  return (
    <p>
      {credit.sourceUrl ? (
        <a href={credit.sourceUrl} target="_blank" rel="noopener noreferrer">{credit.creator}</a>
      ) : (
        <span>{credit.creator}</span>
      )}
      {' · '}
      {credit.licenseUrl ? (
        <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer">{credit.license}</a>
      ) : credit.license}
      <small>{credit.edits}</small>
    </p>
  )
}

export function PhotoInfo({ credit, panoramas }: { credit: Credit, panoramas?: CreditEntry[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button
        type="button"
        className="photo-info"
        aria-label="Photo information"
        aria-haspopup="dialog"
        title="Photo information"
        onClick={() => dialog.current?.showModal()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16.5v-6M12 9V7" />
        </svg>
      </button>
      <dialog
        className="photo-licenses"
        ref={dialog}
        aria-label="Photo information"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <form method="dialog"><button aria-label="Close">×</button></form>
        <h2>Photo information</h2>
        <License credit={credit} />
        {panoramas && panoramas.length > 0 && (
          <>
            <h3>360° images</h3>
            {panoramas.map(({ id, credit }) => <License key={id} credit={credit} />)}
          </>
        )}
      </dialog>
    </>
  )
}
