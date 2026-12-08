/**
 * A PDF link for the embedded viewer without the browser's own toolbar: Chrome and Edge read #toolbar=0 (the fragment
 * is never sent to the server, so the signed link is unchanged). Used for SOP files, whose toolbar download button
 * would save the file under the storage object's name instead of "<SOP title>_v<version>.<ext>".
 */
export function withoutViewerToolbar(url: string): string {
  return url.includes('#') ? url : `${url}#toolbar=0&navpanes=0`
}
