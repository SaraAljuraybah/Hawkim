import type { Sop } from '../data/mock/types'

/** Text as searched: trimmed, ignoring case, runs of spaces as one. Arabic text is kept as it is (it has no case). */
export const searchText = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase()

/** An SOP matches a search when its title or code contains it (an empty search matches every SOP). */
export function sopMatchesSearch(sop: Pick<Sop, 'title' | 'code'>, query: string): boolean {
  const search = searchText(query)
  return !search || searchText(sop.title).includes(search) || searchText(sop.code).includes(search)
}
