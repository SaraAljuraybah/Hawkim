import { useId, type ReactNode } from 'react'
import { RequiredMark } from './FieldShell'

interface FieldGroupProps {
  legend: string
  children: ReactNode
  /** Text under the legend, linked to the group (e.g. what the group is for). */
  hint?: string
  /** Red asterisk after the legend, when every field of the group is required. */
  requiredMark?: boolean
  /**
   * Inside another bordered group: no box of its own, so there's no double border; the legend reads like a
   * field label (as EitherFieldGroup's nested style).
   */
  nested?: boolean
  className?: string
}

/**
 * A titled group of form fields in a bordered box: a <fieldset> whose <legend> names it, styled like the
 * Address group (EitherFieldGroup). The fields keep their own labels, hints and errors.
 */
export function FieldGroup({ legend, children, hint, requiredMark = false, nested = false, className = '' }: FieldGroupProps) {
  const hintId = `${useId()}-hint`
  return (
    <fieldset aria-describedby={hint ? hintId : undefined} className={`min-w-0 ${nested ? '' : 'rounded-lg border border-beige p-4'} ${className}`}>
      <legend className={nested ? 'mb-1.5 text-sm font-medium text-maroon' : 'px-1 text-sm font-bold text-maroon'}>
        {legend}
        {requiredMark && <RequiredMark />}
      </legend>
      {hint && <p id={hintId} className="mb-3 text-sm text-text-gray">{hint}</p>}
      <div className="space-y-5">{children}</div>
    </fieldset>
  )
}
