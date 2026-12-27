import { documentFile, documentZip, type DocumentItem } from '../api/documents'
import { toast } from '../components/Toast'
import { isoLocal } from './dates'

// Share / download a document. On an iPhone the share sheet only opens while the tap that asked for it is fresh, so files are
// fetched when a document is opened or ticked (prefetch) and the Share tap itself has nothing to wait for.

type Doc = Pick<DocumentItem, 'id' | 'title' | 'owner' | 'file_name' | 'mime_type'>
const cache = new Map<number, Promise<File>>()

// "Mom's PAN card", as it is said; the server names files the same way (documents.named).
export function docName(doc: Pick<Doc, 'title' | 'owner'>) {
  return !doc.owner || doc.owner === 'Me' || doc.title.toLowerCase().includes(doc.owner.toLowerCase()) ? doc.title : `${doc.owner}'s ${doc.title}`
}

function fileName(doc: Doc) {
  const ext = doc.file_name.includes('.') ? doc.file_name.split('.').pop() : ''
  const base = docName(doc).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document'
  return ext ? `${base}.${ext}` : base
}

export function prefetch(docs: Doc[]) {
  for (const doc of docs) {
    if (cache.has(doc.id)) continue
    const file = documentFile(doc.id).then((blob) => new File([blob], fileName(doc), { type: doc.mime_type }))
    file.catch(() => cache.delete(doc.id))
    cache.set(doc.id, file)
  }
}

export function forgetFiles() {
  cache.clear()
}

function getFiles(docs: Doc[]) {
  prefetch(docs)
  return Promise.all(docs.map((d) => cache.get(d.id)!))
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

const problem = () => toast("That didn't work. Check your connection and try again.")

/** One file downloads as itself; several come as one ZIP. */
export async function download(docs: Doc[]) {
  try {
    if (docs.length === 1) {
      const [file] = await getFiles(docs)
      save(file, file.name)
    } else save(await documentZip(docs.map((d) => d.id)), `MyConfia documents ${isoLocal(new Date())}.zip`)
    toast('Saved to your downloads')
  } catch {
    problem()
  }
}

/** The phone's own share sheet with the real files (WhatsApp, Mail...); a download where that isn't possible. */
export async function share(docs: Doc[]) {
  try {
    const files = await getFiles(docs)
    if (typeof navigator.canShare !== 'function' || !navigator.canShare({ files })) return download(docs)
    await navigator.share({ files })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    if (e instanceof DOMException && e.name === 'NotAllowedError') toast('Ready now. Tap Share once more.')
    else problem()
  }
}

/** Opens it in the browser's own viewer. The empty tab is opened during the tap, or it would be blocked. */
export const openDocument = (doc: Doc) => openWith(async () => (await getFiles([doc]))[0])

/** The same for a file in someone else's shared space, which comes from its own address. */
export const openFile = (title: string, type: string, get: () => Promise<Blob>) =>
  openWith(async () => new File([await get()], `${title.replace(/[\\/:*?"<>|]+/g, '-')}${{ 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' }[type] ?? ''}`, { type }))

async function openWith(get: () => Promise<File>) {
  const win = window.open('', '_blank')
  try {
    const file = await get()
    // Only a picture or a PDF is shown: a saved web page would run as if it were the app.
    if (!win || !/^(image\/(png|jpeg|webp|gif)|application\/pdf)$/.test(file.type)) {
      win?.close()
      return save(file, file.name)
    }
    const url = URL.createObjectURL(file)
    win.location.href = url
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch {
    win?.close()
    problem()
  }
}
