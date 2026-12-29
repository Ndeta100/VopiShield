import { AppWindow, Search, X } from 'lucide-react'
import { useState, type RefObject } from 'react'
import type { WindowChoice } from '../../shared/ipc'

interface Props {
  ref: RefObject<HTMLDialogElement | null>
  /** Null while the list is loading. */
  windows: WindowChoice[] | null
  onSelect: (index: number, choice: WindowChoice) => void
}

export function WindowPicker({ ref, windows, onSelect }: Props) {
  const [query, setQuery] = useState('')
  // Keep the original index: it is what the main process knows.
  const matches = (windows ?? [])
    .map((choice, index) => ({ choice, index }))
    .filter(({ choice }) =>
      choice.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
  return (
    <dialog
      ref={ref}
      className="picker"
      aria-labelledby="picker-title"
      onClose={() => setQuery('')}
      onClick={({ target, currentTarget }) => {
        // The backdrop belongs to the dialog element itself.
        if (target === currentTarget) currentTarget.close()
      }}
    >
      <div className="picker-body">
        <div className="picker-head">
          <h2 id="picker-title">Choose a window</h2>
          <button
            className="icon"
            aria-label="Close"
            onClick={() => ref.current?.close()}
          >
            <X aria-hidden />
          </button>
        </div>
        <p>Only this window is recorded, never the rest of your screen.</p>
        <label className="search">
          <Search aria-hidden />
          <input
            type="search"
            autoFocus
            placeholder="Search"
            aria-label="Search windows"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="choices">
          {matches.map(({ choice, index }) => (
            <button key={index} onClick={() => onSelect(index, choice)}>
              {choice.icon ? (
                <img src={choice.icon} alt="" />
              ) : (
                <AppWindow aria-hidden />
              )}
              <span>{choice.name}</span>
            </button>
          ))}
          {!matches.length && (
            <p>
              {!windows
                ? 'Finding windows…'
                : windows.length
                  ? 'No window with that name.'
                  : 'No open windows. Open an app and try again.'}
            </p>
          )}
        </div>
      </div>
    </dialog>
  )
}
