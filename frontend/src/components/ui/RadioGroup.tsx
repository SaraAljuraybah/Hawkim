import { useId } from 'react'
import { RequiredMark } from './FieldShell'

export interface RadioOption<Value extends string> {
  value: Value
  label: string
}

interface RadioGroupProps<Value extends string> {
  /** Name shared by the radio buttons. */
  name: string
  legend: string
  /** Text under the legend, linked to the group. */
  hint?: string
  options: readonly RadioOption<Value>[]
  value: Value
  onChange: (next: Value) => void
  /** Red asterisk after the legend (a choice is required). */
  requiredMark?: boolean
  /** The id of what the choice shows (e.g. the fields of the chosen option). */
  controls?: string
  /**
   * Read out by screen readers after the choice changes (e.g. which fields are now shown). Empty: nothing is read;
   * keep it empty until the person changes the choice.
   */
  announcement?: string
  className?: string
}

/**
 * Fieldset of radio buttons with a legend and hint, in the style of CheckboxGroup. One choice only. Native radio
 * buttons: Tab reaches the group and the arrow keys move the choice.
 */
export function RadioGroup<Value extends string>({
  name,
  legend,
  hint,
  options,
  value,
  onChange,
  requiredMark = false,
  controls,
  announcement = '',
  className = '',
}: RadioGroupProps<Value>) {
  const hintId = `${useId()}-hint`
  return (
    <fieldset aria-describedby={hint ? hintId : undefined} className={`min-w-0 ${className}`}>
      <legend className="mb-1.5 text-sm font-medium text-maroon">
        {legend}
        {requiredMark && <RequiredMark />}
      </legend>
      {hint && <p id={hintId} className="mb-2 text-sm text-text-gray">{hint}</p>}
      <div className="grid divide-y divide-beige rounded-lg border border-text-gray/40 bg-white sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        {options.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              aria-controls={controls}
              onChange={() => onChange(option.value)}
              className="size-4 shrink-0 cursor-pointer accent-maroon"
            />
            <span className="text-[0.9375rem] text-maroon">{option.label}</span>
          </label>
        ))}
      </div>
      <p aria-live="polite" className="sr-only">{announcement}</p>
    </fieldset>
  )
}
