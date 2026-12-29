import { ArrowUpRight, X } from 'lucide-react'
import type { RefObject } from 'react'

interface Props {
  ref: RefObject<HTMLDialogElement | null>
  /** Null while the list is loading. */
  windows: string[] | null
  onSelect: (index: number, name: string) => void
}

export function WindowPicker({ ref, windows, onSelect }: Props) {
  return (
    <dialog ref={ref} aria-labelledby="picker-title">
      <div className="line">
        <span id="picker-title">Choose a window</span>
        <span className="spacer" />
        <button aria-label="Close" onClick={() => ref.current?.close()}>
          <X aria-hidden />
        </button>
      </div>
      <p>Only the selected window will appear in your preview.</p>
      {windows?.length ? (
        windows.map((name, index) => (
          <button key={index} onClick={() => onSelect(index, name)}>
            <span>{name}</span>
            <ArrowUpRight aria-hidden />
          </button>
        ))
      ) : (
        <p>
          {windows
            ? 'No available windows. Open an app and try again.'
            : 'Finding windows…'}
        </p>
      )}
    </dialog>
  )
}
