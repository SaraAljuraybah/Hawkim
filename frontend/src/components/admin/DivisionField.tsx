import type { RefObject } from 'react'
import type { AdminAddUserContent } from '../../content/types'
import type { Department, Division } from '../../data/mock/types'
import { staffDivisionChoices } from '../../lib/userAdmin'
import { SelectCombobox } from '../ui/SelectCombobox'

interface DivisionFieldProps {
  /** The organization's active divisions (the shared store), those with no departments yet included. */
  divisions: Division[]
  /** The departments a user can join (their divisions are always offered). */
  departments: Pick<Department, 'divisionId' | 'divisionName' | 'removedAt'>[]
  content: AdminAddUserContent['division']
  /** A division or ''. */
  value: string
  error?: string
  onChange: (division: string) => void
  onBlur?: (division: string) => void
  inputRef?: RefObject<HTMLInputElement | null>
  className?: string
}

/**
 * The required Division of a user, chosen before the department: a searchable list of every active division,
 * by name. A division with no departments yet can be chosen too; the Department field then explains that it has none.
 */
export function DivisionField({ divisions, departments, content, value, error, onChange, onBlur, inputRef, className }: DivisionFieldProps) {
  const options = staffDivisionChoices(divisions, departments).map((division) => ({
    value: division.id,
    label: division.name,
  }))
  return (
    <SelectCombobox
      inputRef={inputRef}
      name="division"
      label={content.label}
      placeholder={content.placeholder}
      options={options}
      value={value}
      error={error}
      required
      requiredMark
      toggleLabel={content.toggle}
      noMatchesText={content.noMatches}
      onChange={onChange}
      onBlur={onBlur}
      className={className}
    />
  )
}
