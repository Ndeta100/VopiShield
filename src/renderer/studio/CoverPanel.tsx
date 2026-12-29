import { Segmented } from '../lib/Segmented'
import type { StudioController, StudioState } from './studio-controller'

const LOOKS = [
  { value: 'solid', label: 'Color' },
  { value: 'frosted', label: 'Frosted blur' },
] as const

const COLORS = [
  { value: '#000000', label: 'Black' },
  { value: '#ffffff', label: 'White' },
  { value: '#1b2140', label: 'Midnight' },
  { value: '#6d5cff', label: 'Violet' },
  { value: '#1f6bff', label: 'Blue' },
  { value: '#17b890', label: 'Green' },
  { value: '#e23f86', label: 'Pink' },
]

interface Props {
  controller: StudioController
  state: StudioState
}

/** How everything hidden looks in the video. */
export function CoverPanel({ controller, state: { style } }: Props) {
  const custom = !COLORS.some(({ value }) => value === style.color)
  return (
    <>
      <h2>Look of hidden parts</h2>
      <Segmented
        name="cover-look"
        label="Style"
        value={style.look}
        options={LOOKS}
        onChange={(look) => controller.updateStyle({ look })}
      />
      {style.look === 'solid' ? (
        <fieldset className="field">
          <legend>Color</legend>
          <div className="swatches">
            {COLORS.map(({ value, label }) => (
              <input
                key={value}
                type="radio"
                name="cover-color"
                aria-label={label}
                title={label}
                data-color={label.toLowerCase()}
                checked={style.color === value}
                onChange={() => controller.updateStyle({ color: value })}
              />
            ))}
            <input
              type="color"
              id="cover-custom"
              aria-label="Your own color"
              title="Your own color"
              data-used={custom}
              value={style.color}
              onChange={({ target }) =>
                controller.updateStyle({ color: target.value })
              }
            />
          </div>
        </fieldset>
      ) : (
        <p className="note">
          Looks like a blur, but is made only from the colors around it. What it
          hides is not in the video, so nobody can undo it.
        </p>
      )}
    </>
  )
}
