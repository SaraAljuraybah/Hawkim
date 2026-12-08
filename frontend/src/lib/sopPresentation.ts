import type { Sop, SopVersion } from '../data/mock/types'

/** Presentation only: internal SOP codes, file names and identifiers stay unchanged. */
export function sopDownloadName(title: string, version: string, fileType: string): string {
  // Remove file-system separators, control characters and trailing dots/spaces. Keep Unicode titles.
  const name = Array.from(title, (character) => character.charCodeAt(0) < 32 ? ' ' : character).join('')
    .replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  return `${name}_v${version}.${fileType}`
}

/**
 * The name every download of an SOP file is saved under: "<SOP title>_v<version>.<ext>", for the version whose file it
 * is (an old version keeps its own number); without `version`, the SOP's current version.
 */
export function sopVersionDownloadName(sop: Pick<Sop, 'title' | 'version' | 'fileType'>, version?: Pick<SopVersion, 'version' | 'fileType'>): string {
  return sopDownloadName(sop.title, version?.version ?? sop.version, version?.fileType ?? sop.fileType)
}

/** Retain the uploaded file label unless it exposes the SOP's generated serial number. */
export function sopFileLabel(sop: Pick<Sop, 'title' | 'version' | 'fileType' | 'fileName' | 'code'>): string {
  return sop.code && sop.fileName.toLowerCase().includes(sop.code.toLowerCase())
    ? sopDownloadName(sop.title, sop.version, sop.fileType)
    : sop.fileName
}
