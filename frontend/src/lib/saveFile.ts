/**
 * Saves a file the browser already holds under exactly `name`, through an <a download> on a blob: link of this page.
 * Every browser (Chrome, Edge, Safari, Firefox) honours the download attribute for its own blob: links, Unicode
 * names and spaces included, so the name never depends on the server's headers or the link it came from.
 */
export function saveBlobAs(blob: Blob, name: string, doc: Document = document): void {
  const href = URL.createObjectURL(blob)
  const link = doc.createElement('a')
  link.href = href
  link.download = name
  link.style.display = 'none'
  doc.body.append(link)
  link.click()
  link.remove()
  // Revoked later, not at once: Safari can still be reading the blob just after click().
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}
