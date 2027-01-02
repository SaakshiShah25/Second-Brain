import { PlainError } from './plainWords'
// What the app keeps on this phone so it works with no internet: encrypted (AES-GCM) in IndexedDB, for each person who signed in here.
// The key is made on the phone and can't be read out of the browser, not even by this app; it can only be used. That protects a copied
// file or a backup of the phone. It does not protect an unlocked phone: that is what the phone's own lock and the app lock are for.

let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('confia-vault', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('keys')
      req.result.createObjectStore('kv')
    }
    req.onsuccess = () => {
      req.result.onclose = () => (opening = null)
      resolve(req.result)
    }
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

async function run<T>(store: 'keys' | 'kv', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = work(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}

/** Private windows and pages without https have no encryption or storage: then nothing is kept, and the app needs a connection. */
export const vaultWorks = typeof indexedDB !== 'undefined' && typeof crypto !== 'undefined' && !!crypto.subtle

const keys = new Map<string, Promise<CryptoKey>>()

async function makeKey(user: string): Promise<CryptoKey> {
  const kept = await run<CryptoKey | undefined>('keys', 'readonly', (s) => s.get(user))
  if (kept) return kept
  const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  // Two tabs opening at once: `add` refuses the second, which then uses the first one's.
  return run('keys', 'readwrite', (s) => s.add(fresh, user)).then(
    () => fresh,
    async () => {
      const first = await run<CryptoKey | undefined>('keys', 'readonly', (s) => s.get(user))
      if (!first) throw new PlainError('No key could be kept on this phone.')
      return first
    },
  )
}

function keyOf(user: string): Promise<CryptoKey> {
  let key = keys.get(user)
  if (!key) {
    key = makeKey(user)
    key.catch(() => keys.delete(user))
    keys.set(user, key)
  }
  return key
}

export async function vaultPut(user: string, name: string, value: unknown): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(user), new TextEncoder().encode(JSON.stringify(value)))
  await run('kv', 'readwrite', (s) => s.put({ iv, data }, `${user}/${name}`))
}

/** null: nothing is kept under that name. Trouble reading it is an error, never "nothing". */
export async function vaultGet<T>(user: string, name: string): Promise<T | null> {
  const kept = await run<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined>('kv', 'readonly', (s) => s.get(`${user}/${name}`))
  if (!kept) return null
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: kept.iv }, await keyOf(user), kept.data)
  return JSON.parse(new TextDecoder().decode(plain)) as T
}

export const vaultDelete = (user: string, name: string) => run('kv', 'readwrite', (s) => s.delete(`${user}/${name}`))

/** Everything of this person on this phone, and the key with it. */
export async function vaultWipe(user: string): Promise<void> {
  keys.delete(user)
  await run('kv', 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${user}/`, `${user}/￿`)))
  await run('keys', 'readwrite', (s) => s.delete(user))
}

/** One tab at a time may read-and-write the same thing. */
export function alone<T>(name: string, work: () => Promise<T>): Promise<T> {
  return navigator.locks ? (navigator.locks.request(name, work) as Promise<T>) : work()
}
