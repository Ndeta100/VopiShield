interface Props<T extends string | number> {
  /** Also the prefix of each option's id. */
  name: string
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}

/** A row of choices. Real radio buttons keep it usable from the keyboard. */
export function Segmented<T extends string | number>(props: Props<T>) {
  const { name, label, value, options, disabled = false, onChange } = props
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{label}</legend>
      <div className="segmented">
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              id={`${name}-${option.value}`}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
