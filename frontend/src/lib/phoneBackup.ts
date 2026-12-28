// The backup file of the spaces on this phone: locked with a password the person chooses. It is never kept anywhere, so a forgotten
// password means the file can't be opened by anybody, us included.
import { asSpaces, type PhoneSpace } from './phoneRules.ts'

const ROUNDS = 600_000 // PBKDF2 with SHA-256: about a second on a phone, and as long for each guess
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(Array.from(new Uint8Array(b as ArrayBuffer), (x) => String.fromCharCode(x)).join(''))
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function keyFrom(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function lockBackup(spaces: PhoneSpace[], password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt, ROUNDS), new TextEncoder().encode(JSON.stringify(spaces)))
  return JSON.stringify({ kind: 'myconfia-phone-spaces', version: 1, rounds: ROUNDS, salt: b64(salt), iv: b64(iv), data: b64(data) })
}

export class BackupError extends Error {}

export async function openBackup(file: string, password: string): Promise<PhoneSpace[]> {
  let f: { kind?: string; version?: number; rounds: number; salt: string; iv: string; data: string }
  try {
    f = JSON.parse(file)
  } catch {
    throw new BackupError('That isn’t a MyConfía backup file.')
  }
  if (f?.kind !== 'myconfia-phone-spaces') throw new BackupError('That isn’t a MyConfía backup file.')
  if (f.version !== 1 || !(f.rounds >= 100_000 && f.rounds <= 5_000_000)) throw new BackupError('This backup was made by a newer version of the app.')
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(f.iv) }, await keyFrom(password, bytes(f.salt), f.rounds), bytes(f.data))
  } catch {
    throw new BackupError('It didn’t open. Check the password.')
  }
  const spaces = asSpaces(JSON.parse(new TextDecoder().decode(plain)))
  if (!spaces) throw new BackupError('This backup is damaged.')
  return spaces
}
