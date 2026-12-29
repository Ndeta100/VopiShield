import { Keyboard } from 'lucide-react'

export function ShortcutHint({ available }: { available: boolean }) {
  return (
    <div className="hint">
      <Keyboard aria-hidden />
      <p>
        {available
          ? 'Ctrl + Shift + F9 covers this video.'
          : 'Shortcut unavailable. Use Shield now.'}{' '}
        Other apps and screen shares are unaffected.
      </p>
    </div>
  )
}
