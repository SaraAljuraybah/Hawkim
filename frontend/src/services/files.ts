/*
 * SOP files in the private sop-files bucket (see supabase/migrations/). Each file is stored in its
 * organization's folder as "<organization id>/<uploader id>/<random id>.pdf|docx"; its original name is kept in the
 * database and used for downloads. Files are opened through signed links that last
 * 10 minutes; a new link is made each time a file is shown.
 */

import type { SopFileType } from '../data/mock/types'
import type { StoredFile } from './sops'
import { fileTooLarge, SOP_FILE_MAX_BYTES } from '../lib/fileLimits'
import { localFileUrl } from '../lib/prototypeFiles'
import { saveBlobAs } from '../lib/saveFile'
import { supabase } from './supabase'
import { organizationFolder } from './organizationFolder'

const BUCKET = 'sop-files'
/** How long a signed link works, in seconds. */
export const SIGNED_URL_SECONDS = 10 * 60

/** The type sent with each upload. Some systems report an empty type for .docx, which the bucket would refuse. */
const CONTENT_TYPES: Record<SopFileType, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

/** The file's type from its name, or undefined when it isn't a PDF or Word (.docx) file. */
export function fileTypeOf(fileName: string): SopFileType | undefined {
  const name = fileName.toLowerCase()
  return name.endsWith('.pdf') ? 'pdf' : name.endsWith('.docx') ? 'docx' : undefined
}

/** Where a new upload by this person goes: their folder in their organization's, a random name and the file's extension. */
export function storagePathFor(organizationId: string, userId: string, fileType: SopFileType, id: string = crypto.randomUUID()): string {
  return `${organizationId}/${userId}/${id}.${fileType}`
}

/** Uploads a file for a new SOP or version (never replacing one). */
export async function uploadSopFile(userId: string, file: File): Promise<StoredFile> {
  const fileType = fileTypeOf(file.name)
  if (!fileType) throw new Error('Only PDF and DOCX files can be uploaded')
  // Checked before uploading: the sop-files bucket would refuse it anyway, after the whole file was sent.
  if (fileTooLarge(file, SOP_FILE_MAX_BYTES)) throw new Error('SOP files must be 10 MB or smaller')
  const storagePath = storagePathFor(await organizationFolder(), userId, fileType)
  const { error } = await supabase().storage.from(BUCKET).upload(storagePath, file, { contentType: CONTENT_TYPES[fileType], upsert: false })
  if (error) throw new Error(error.message)
  return { storagePath, fileName: file.name }
}

/**
 * A link to the file that works for 10 minutes. With `downloadName` the browser saves
 * it under that name instead of showing it.
 */
export async function signedFileUrl(storagePath: string, downloadName?: string): Promise<string> {
  const { data, error } = await supabase()
    .storage.from(BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_SECONDS, downloadName ? { download: downloadName } : undefined)
  if (error || !data) throw new Error(error?.message ?? 'No link was created')
  return data.signedUrl
}

/**
 * The file of a version, made when it is opened or downloaded: a new signed link for stored files
 * (so an earlier, expired link is never reused), the URL of a sample file (only object URLs and
 * same-origin paths), or undefined.
 */
export async function fileUrlOf(file: { storagePath?: string; fileUrl?: string }, downloadName?: string): Promise<string | undefined> {
  if (file.storagePath) return signedFileUrl(file.storagePath, downloadName)
  return localFileUrl(file.fileUrl)
}

/**
 * Saves an SOP file under `name` ("<SOP title>_v<version>.<ext>", sopVersionDownloadName), whatever the stored object
 * is called. The file is read through a fresh signed link (or a sample file's URL) and saved from the browser's memory
 * (saveBlobAs), so the saved name is exactly `name` in every browser, Arabic and spaces included, and never the storage
 * object's name. The stored file and its file_name are unchanged.
 */
export async function downloadFileAs(file: { storagePath?: string; fileUrl?: string }, name: string): Promise<void> {
  const url = await fileUrlOf(file)
  if (!url) throw new Error('The file is unavailable')
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The file could not be read (HTTP ${response.status})`)
  saveBlobAs(await response.blob(), name)
}
