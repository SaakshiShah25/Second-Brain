// The copy of your things on this phone, so the app opens and shows them with no internet: what the screens have loaded, kept encrypted
// (lib/vault.ts) and put back before the first screen is drawn. Spaces other people share with you are left out, because the owner can
// close them at any time.
import { dehydrate, hydrate, type DehydratedState, type Query, type QueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import type { UserPreference } from '../api/types'
import { isOffline } from './connection'
import { closeOutbox, flushOutbox, openOutbox, rememberOfflineReady } from './outbox'
import { closePhoneSpaces, openPhoneSpaces } from './phoneSpaces'
import { vaultDelete, vaultGet, vaultPut, vaultWipe, vaultWorks } from './vault'

const NAME = 'copy'
const VERSION = 1 // raise it when what the screens keep changes shape: an older copy is then left alone
const KEPT = new Set(['tasks', 'notes', 'initiatives', 'lists', 'people', 'settings', 'boards'])
const SAVE_AFTER = 2500

const keep = (q: Query) => KEPT.has(String(q.queryKey[0])) && q.state.status === 'success' && q.state.data !== undefined

let user: string | null = null
let opening: Promise<void> | null = null
let stop: (() => void) | null = null

/** Opens this person's copy. Trouble with it is never in the way: the app then loads everything as it always did. */
export function openOffline(forUser: string, client: QueryClient): Promise<void> {
  if (user === forUser && opening) return opening
  if (user) client.clear() // somebody else was signed in here
  stop?.()
  user = forUser
  opening = open(forUser, client)
  return opening
}

async function open(forUser: string, client: QueryClient): Promise<void> {
  if (!vaultWorks) return
  await openPhoneSpaces(forUser)
  if (user !== forUser) return
  try {
    const copy = await vaultGet<{ version: number; state: DehydratedState }>(forUser, NAME)
    if (user !== forUser) return
    if (copy?.version === VERSION) hydrate(client, copy.state)
  } catch (e) {
    console.warn('The copy on this phone could not be opened.', e)
  }
  try {
    await openOutbox(forUser, client)
  } catch (e) {
    console.warn('What was waiting on this phone could not be opened.', e)
  }
  if (user !== forUser) return

  let timer: number | undefined
  const save = () => {
    window.clearTimeout(timer)
    timer = undefined
    if (user === forUser) vaultPut(forUser, NAME, { version: VERSION, state: dehydrate(client, { shouldDehydrateQuery: keep, shouldDehydrateMutation: () => false }) }).catch(() => {})
  }
  const unsubscribe = client.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' || e.action.type !== 'success' || !keep(e.query)) return
    if (e.query.queryKey[0] === 'settings') rememberOfflineReady(e.query.state.data as UserPreference)
    timer ??= window.setTimeout(save, SAVE_AFTER)
  })
  const hidden = () => {
    if (document.visibilityState === 'hidden' && timer !== undefined) save() // the app may be closed now
    if (document.visibilityState === 'visible') void flushOutbox()
  }
  document.addEventListener('visibilitychange', hidden)
  const early = window.setTimeout(() => {
    void flushOutbox()
    fetchForLater(client)
  }, 4000)
  stop = () => {
    window.clearTimeout(timer)
    window.clearTimeout(early)
    unsubscribe()
    document.removeEventListener('visibilitychange', hidden)
  }
}

/** What a person would want to see with no internet, even if they haven't opened that screen lately. */
function fetchForLater(client: QueryClient) {
  if (isOffline()) return
  const all: [unknown[], string][] = [
    [['tasks', 'all'], '/api/tasks?status_filter=all'],
    [['tasks', 'open'], '/api/tasks?status_filter=open'],
    [['notes'], '/api/notes'],
    [['initiatives'], '/api/initiatives'],
    [['lists'], '/api/lists'],
    [['people'], '/api/people'],
  ]
  for (const [queryKey, path] of all) void client.prefetchQuery({ queryKey, queryFn: () => api.get(path), staleTime: 10 * 60_000, meta: { handlesOwnErrors: true } })
}

/** Signing out: the copy goes. What hasn't been sent yet, and the spaces that exist only here, stay, encrypted, for when the same person
 *  signs in here again. */
export async function closeOffline(client: QueryClient, everything = false): Promise<void> {
  const was = user
  user = null
  stop?.()
  stop = null
  closeOutbox()
  closePhoneSpaces()
  client.clear()
  if (was && vaultWorks) await (everything ? vaultWipe(was) : vaultDelete(was, NAME)).catch(() => {})
}
