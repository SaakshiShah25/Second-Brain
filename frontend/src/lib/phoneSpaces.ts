// The spaces that exist only on this phone, kept in its vault (lib/vault.ts). This file and everything that shows them make no request:
// nothing in them reaches our server, an AI or a connected app. Signing out leaves them here, locked, for the same person.
import { useSyncExternalStore } from 'react'
import { change as changeOne, restore, type PhoneItem, type PhoneSpace } from './phoneRules'
import { alone, vaultGet, vaultPut, vaultWorks } from './vault'
import { PlainError } from './plainWords'

const NAME = 'phone-spaces'
const BACKED_UP = 'phone-backup'

interface State {
  spaces: PhoneSpace[]
  status: 'closed' | 'open' | 'broken' // broken: something is there but couldn't be read. Then nothing may be written over it.
  backedUp: string | null
}
const CLOSED: State = { spaces: [], status: 'closed', backedUp: null }

let user: string | null = null
let state = CLOSED
const listeners = new Set<() => void>()
const otherTabs = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('confia-phone-spaces') : null

function show(next: State) {
  state = next
  listeners.forEach((l) => l())
}

async function read(mine: string): Promise<State> {
  try {
    return { spaces: (await vaultGet<PhoneSpace[]>(mine, NAME)) ?? [], backedUp: await vaultGet<string>(mine, BACKED_UP), status: 'open' }
  } catch {
    return { ...CLOSED, status: 'broken' }
  }
}

export async function openPhoneSpaces(forUser: string): Promise<void> {
  user = forUser
  show(CLOSED)
  if (!vaultWorks) return
  const kept = await read(forUser)
  if (user === forUser) show(kept)
}

export function closePhoneSpaces() {
  user = null
  show(CLOSED)
}

otherTabs?.addEventListener('message', async (e) => {
  const mine = user
  if (!mine || e.data !== mine) return
  const kept = await read(mine)
  if (user === mine) show(kept)
})

/** Read again, changed and written while no other tab may; shown only once it is kept. */
async function change(how: (now: PhoneSpace[]) => PhoneSpace[]): Promise<void> {
  const mine = user
  if (!mine || state.status !== 'open') throw new PlainError('The spaces on this phone can’t be opened just now.')
  await alone('confia-phone-spaces', async () => {
    const next = how((await vaultGet<PhoneSpace[]>(mine, NAME)) ?? [])
    await vaultPut(mine, NAME, next)
    if (user === mine) show({ ...state, spaces: next })
  })
  otherTabs?.postMessage(mine)
}

const now = () => new Date().toISOString()

export async function addPhoneSpace(name: string): Promise<string> {
  // Asks the browser not to clear this when the phone runs low on room. It may say no, which is why the backup matters.
  await navigator.storage?.persist?.().catch(() => false)
  const id = crypto.randomUUID()
  await change((all) => [...all, { id, name, changed: now(), items: [] }])
  return id
}
export const renamePhoneSpace = (id: string, name: string) => change((all) => changeOne(all, id, (s) => ({ ...s, name, changed: now() })))
export const deletePhoneSpace = (id: string) => change((all) => all.filter((s) => s.id !== id))

export function addPhoneItem(spaceId: string, item: Pick<PhoneItem, 'kind' | 'text' | 'due'>) {
  const at = now()
  return change((all) => changeOne(all, spaceId, (s) => ({ ...s, items: [...s.items, { ...item, id: crypto.randomUUID(), done: false, added: at, changed: at }] })))
}
export const editPhoneItem = (spaceId: string, id: string, fields: Partial<Pick<PhoneItem, 'text' | 'due' | 'done'>>) =>
  change((all) => changeOne(all, spaceId, (s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...fields, changed: now() } : i)) })))
export const deletePhoneItem = (spaceId: string, id: string) => change((all) => changeOne(all, spaceId, (s) => ({ ...s, items: s.items.filter((i) => i.id !== id) })))

export const restorePhoneSpaces = (backup: PhoneSpace[]) => change((all) => restore(all, backup))

export async function rememberBackup() {
  const mine = user
  if (!mine) return
  const at = now()
  await vaultPut(mine, BACKED_UP, at)
  if (user === mine) show({ ...state, backedUp: at })
}

export function usePhoneSpaces(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export const phoneSpacesWork = vaultWorks
