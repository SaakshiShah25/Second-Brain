/** Hands a file to the phone: the share sheet where there is one (save to Files, send on
 * WhatsApp, email), otherwise a plain download. False: the person closed the share sheet. */
export async function shareOrDownload(file: File): Promise<boolean> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name })
      return true
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false // closed the share sheet
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
