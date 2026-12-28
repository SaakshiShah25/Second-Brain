// What is recorded but not yet safely with the server, kept on this phone (IndexedDB). A piece is saved again every five
// seconds while it grows, so a crash loses seconds and not the meeting; it is deleted once the server has written it down.

export interface MeetingInfo {
  clientId: string
  userId: string
  startedAt: string
  localDate: string
  place: string
  personIds: number[]
  names: string[]
  spaceId: number | null
  pieces: number // how many there are in all, once it is over
  over: boolean // the person pressed Stop
}

export interface Piece {
  clientId: string
  seq: number
  blob: Blob
  seconds: number
}

let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('confia-meetings', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meetings', { keyPath: 'clientId' })
      req.result.createObjectStore('pieces', { keyPath: ['clientId', 'seq'] })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

async function run<T>(store: 'meetings' | 'pieces', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = work(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

const ofMeeting = (clientId: string) => IDBKeyRange.bound([clientId, 0], [clientId, Infinity])

export const saveMeeting = (m: MeetingInfo) => run('meetings', 'readwrite', (s) => s.put(m))
export const savePiece = (p: Piece) => run('pieces', 'readwrite', (s) => s.put(p))
export const deletePiece = (clientId: string, seq: number) => run('pieces', 'readwrite', (s) => s.delete([clientId, seq]))
export const piecesOf = (clientId: string) => run<Piece[]>('pieces', 'readonly', (s) => s.getAll(ofMeeting(clientId)))
export const savedMeetings = (userId: string) => run<MeetingInfo[]>('meetings', 'readonly', (s) => s.getAll()).then((all) => all.filter((m) => m.userId === userId))

export async function forgetMeeting(clientId: string) {
  await run('pieces', 'readwrite', (s) => s.delete(ofMeeting(clientId)))
  await run('meetings', 'readwrite', (s) => s.delete(clientId))
}
