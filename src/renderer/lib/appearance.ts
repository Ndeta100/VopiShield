import { useEffect, useState } from 'react'
import { z } from 'zod'

export const THEMES = ['system', 'dark', 'light'] as const
export const ACCENTS = ['violet', 'blue', 'mint', 'rose', 'amber'] as const

const schema = z.object({ theme: z.enum(THEMES), accent: z.enum(ACCENTS) })
export type Appearance = z.infer<typeof schema>

const KEY = 'appearance'
const DEFAULTS: Appearance = { theme: 'system', accent: 'violet' }

function load(): Appearance {
  try {
    return schema.parse(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return DEFAULTS
  }
}

/** The colors themselves live in styles.css. */
export function useAppearance() {
  const [appearance, setAppearance] = useState(load)
  useEffect(() => {
    Object.assign(document.documentElement.dataset, appearance)
    try {
      localStorage.setItem(KEY, JSON.stringify(appearance))
    } catch {
      // Storage is optional: the look still applies to this session.
    }
  }, [appearance])
  const update = (change: Partial<Appearance>) =>
    setAppearance((current) => ({ ...current, ...change }))
  return [appearance, update] as const
}
