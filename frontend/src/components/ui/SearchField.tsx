import { useRef, type RefObject } from 'react'
import { Search, X } from 'lucide-react'
import { TextField, type TextFieldProps } from './TextField'

interface SearchFieldProps extends Omit<TextFieldProps, 'type' | 'value' | 'onChange' | 'endAdornment' | 'ref'> {
  value: string
  /** Called with the new text as the user types, and with '' when the field is cleared. */
  onChange: (value: string) => void
  /** Accessible name of the clear (x) button, e.g. "Clear search". */
  clearLabel: string
  /** The input, e.g. to focus it after Clear Filters. */
  inputRef?: RefObject<HTMLInputElement | null>
}

/**
 * A plain text search field: the list filters as the user types. While it has text, a clear (x) button empties it
 * and puts focus back in the field; otherwise a search icon shows. The browser's own clear button is hidden, so
 * there is only one.
 */
export function SearchField({ value, onChange, clearLabel, inputRef, className = '', ...props }: SearchFieldProps) {
  const ownRef = useRef<HTMLInputElement>(null)
  const ref = inputRef ?? ownRef
  return (
    <TextField
      {...props}
      ref={ref}
      type="search"
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`[&_input::-webkit-search-cancel-button]:appearance-none ${className}`}
      endAdornment={value ? (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={() => { onChange(''); ref.current?.focus() }}
          className="inline-flex size-9 items-center justify-center rounded-md text-text-gray transition-colors hover:bg-beige hover:text-maroon"
        >
          <X aria-hidden="true" className="size-4" strokeWidth={2} />
        </button>
      ) : (
        <Search aria-hidden="true" className="mr-2 size-4 text-text-gray" />
      )}
    />
  )
}
