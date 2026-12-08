import { FormDialog } from '../ui/FormDialog'
import { organizationAdminEn as text } from '../../content/organizationAdmin.en'
import type { ManagedDepartment } from '../../services/organizationAdmin'
import { EmailDetail } from './DivisionPreview'

/** What the preview shows: the name (its title), the description and the email. */
export type DepartmentPreviewDepartment = Pick<ManagedDepartment, 'name' | 'email'> & { description?: string | null }

/**
 * A department's details, in the same dialog as DivisionPreview: the name as the title, then Division, Description
 * and Email, and Close. Read-only (no Edit). Opened from Divisions and Departments (Preview) and from a department's
 * name on Organizational Structure. `divisionName` is undefined for a legacy department without a division.
 */
export function DepartmentPreview({ department, divisionName, onClose }: { department: DepartmentPreviewDepartment; divisionName?: string; onClose: () => void }) {
  return <FormDialog open title={department.name} confirmLabel={text.close} onConfirm={() => {}} onClose={onClose}>
    <dl className="-mt-1 space-y-4 text-sm">
      <div>
        <dt className="font-bold text-maroon">{text.division}</dt>
        {divisionName
          ? <dd className="mt-1 break-words text-black">{divisionName}</dd>
          : <dd className="mt-1 text-text-gray">{text.divisionNone}</dd>}
      </div>
      <div>
        <dt className="font-bold text-maroon">{text.description}</dt>
        {/* null (not loaded) and '' (saved empty) both count as none. */}
        {department.description?.trim()
          ? <dd className="mt-1 break-words text-black">{department.description}</dd>
          : <dd className="mt-1 text-text-gray">{text.notProvided}</dd>}
      </div>
      <EmailDetail email={department.email} />
    </dl>
  </FormDialog>
}
