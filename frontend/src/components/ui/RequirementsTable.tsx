import type { ReactNode } from 'react'
import type { Requirement } from '../../data/mock/types'
import { FindingText } from '../compliance/FindingText'
import { tableStyles } from './tableStyles'

/** The labels of a requirements table, from the page's content file. */
export interface RequirementsTableLabels {
  /** The accessible name of the table and of the card list. */
  tableLabel: string
  columns: { id: string; module: string; section: string; title: string; page: string; summary: string }
  /** `{page}` is replaced. */
  page: string
  /** If given, shown instead of an empty module, section, title or summary, or a page that isn't known. */
  none?: string
}

/**
 * GVP requirement passages as a table (ID, Module, Section, Title, Page, Summary) in the admin tables'
 * framed style, with stacked cards on small screens. Used by a GVP version's Requirements and by the
 * compliance report's Requirements.
 * - `layout`: 'md' (the admin pages: the table from md) or 'report' (the table from sm and when printed,
 *   the cards below sm);
 * - `summary`: renders the Summary cell and the card's summary (e.g. the report's "Show more"); otherwise
 *   the text, with its "•" items as a bulleted list (display only: the stored summary doesn't change).
 */
export function RequirementsTable({
  requirements,
  labels,
  layout = 'md',
  summary,
  className = '',
}: {
  requirements: Requirement[]
  labels: RequirementsTableLabels
  layout?: 'md' | 'report'
  summary?: (requirement: Requirement) => ReactNode
  className?: string
}) {
  const columns = labels.columns
  const known = (page: number) => Number.isInteger(page) && page > 0
  const page = (requirement: Requirement) =>
    labels.none !== undefined && !known(requirement.page) ? labels.none : labels.page.replace('{page}', String(requirement.page))
  const value = (text: string) => (labels.none !== undefined && !text.trim() ? labels.none : text)
  const report = layout === 'report'
  const summaryText = (requirement: Requirement) =>
    requirement.summary.trim() ? <FindingText text={requirement.summary} /> : value(requirement.summary)
  return (
    <div className={`${className} ${tableStyles.frame}`.trim()}>
      {/* The table (scrolls inside its frame if ever too wide) */}
      <div className={report ? `${tableStyles.wideFromSm} ${tableStyles.wideScroll}` : `${tableStyles.wide} overflow-x-auto`}>
        <table aria-label={labels.tableLabel} className={tableStyles.table}>
          <thead className={tableStyles.head}>
            <tr className={report ? tableStyles.printHeadRow : undefined}>
              <th scope="col" className={tableStyles.headCell}>{columns.id}</th>
              <th scope="col" className={tableStyles.headCell}>{columns.module}</th>
              <th scope="col" className={tableStyles.headCell}>{columns.section}</th>
              <th scope="col" className={tableStyles.headCell}>{columns.title}</th>
              <th scope="col" className={tableStyles.headCell}>{columns.page}</th>
              <th scope="col" className={tableStyles.headCell}>{columns.summary}</th>
            </tr>
          </thead>
          <tbody className={`${tableStyles.body} align-top`}>
            {requirements.map((requirement) => (
              <tr key={requirement.id} className={report ? tableStyles.printRow : undefined}>
                <th scope="row" className={tableStyles.rowHeader}>{requirement.id}</th>
                <td className={`${tableStyles.cell} whitespace-nowrap text-text-gray`}>{value(requirement.module)}</td>
                <td className={`${tableStyles.cell} whitespace-nowrap text-text-gray`}>{value(requirement.section)}</td>
                <td className={`${tableStyles.cell} font-medium text-maroon`}>{value(requirement.sectionTitle)}</td>
                <td className={`${tableStyles.cell} whitespace-nowrap text-text-gray`}>{page(requirement)}</td>
                <td className={`${tableStyles.cell} text-text-gray`}>{summary ? summary(requirement) : summaryText(requirement)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Stacked cards */}
      <ul aria-label={labels.tableLabel} className={layout === 'md' ? tableStyles.cards : tableStyles.cardsBelowSm}>
        {requirements.map((requirement) => (
          <li key={requirement.id} className="p-4">
            <p className="text-sm font-semibold text-maroon">
              {requirement.id} · {value(requirement.sectionTitle)}
            </p>
            <p className="mt-0.5 text-sm text-text-gray">
              {value(requirement.module)} · {value(requirement.section)} · {page(requirement)}
            </p>
            <div className="mt-1.5 text-sm text-maroon">{summary ? summary(requirement) : summaryText(requirement)}</div>
          </li>
        ))}
      </ul>
    </div>
  )
}
