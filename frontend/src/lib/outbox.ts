// What was done with no internet, kept on this phone (encrypted) until the server has taken it. Every change has an id made here, so
// one that is sent twice is carried out once (sync.py). Nothing is thrown away silently: a change leaves the queue only when it has
// been carried out, or when the person says so (components/OutboxStrip.tsx).
import { useSyncExternalStore } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../api/client'
import type { ChatResult, UserPreference } from '../api/types'
import { isoLocal } from './dates'
import { isOffline } from './connection'
import { nextBatch, settle, type Answer, type Op, type OpKind } from './outboxRules'
import { alone, vaultGet, vaultPut, vaultWorks } from './vault'
import { PlainError } from './plainWords'

const NAME = 'outbox'
const READY = 'confia.offline-ready' // this server takes such changes (it said so in /api/settings)
let user: string | null = null
let client: QueryClient | null = null
let ops: Op[] = []
let sending: Promise<void> | null = null
let retry: number | undefined
const listeners = new Set<() => void>()
const otherTabs = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('confia-outbox') : null

function show(next: Op[]) {
  ops = next
  listeners.forEach((l) => l())
}

/** Changes the queue: read again, changed and written while no other tab may, and shown only once it is safely kept. */
async function change(how: (now: Op[]) => Op[]): Promise<void> {
  const mine = user
  if (!mine) throw new PlainError('Nobody is signed in.')
  await alone('confia-outbox', async () => {
    const gone = ops.filter((o) => o.state === 'sent') // these are only shown, not kept
    const next = how([...gone, ...((await vaultGet<Op[]>(mine, NAME)) ?? [])])
    await vaultPut(mine, NAME, next.filter((o) => o.state !== 'sent'))
    if (user === mine) show(next)
  })
  otherTabs?.postMessage(mine)
}

otherTabs?.addEventListener('message', async (e) => {
  if (e.data !== user || !user) return
  const kept = await vaultGet<Op[]>(user, NAME).catch(() => null)
  if (kept) show(kept)
})

export async function openOutbox(forUser: string, queryClient: QueryClient) {
  client = queryClient
  if (user === forUser) return
  user = forUser
  show([])
  const kept = await vaultGet<Op[]>(forUser, NAME)
  if (user === forUser && kept) show(kept)
}

export function closeOutbox() {
  user = null
  show([])
}

export function rememberOfflineReady(settings: UserPreference | undefined) {
  if (settings?.offline === undefined) return
  try {
    localStorage.setItem(READY, settings.offline ? '1' : '')
  } catch {
    // then it is asked again next time
  }
}

/** Can a change be kept here until later? */
export function canQueue(): boolean {
  try {
    return vaultWorks && user !== null && localStorage.getItem(READY) === '1'
  } catch {
    return false
  }
}

export function useOutbox(): Op[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => ops,
  )
}

let lastTemp = 0
export function makeOp(kind: OpKind, label: string, fields: Record<string, unknown>, more: Partial<Op> = {}): Op {
  const now = new Date()
  if (kind === 'add_task' || kind === 'add_note') lastTemp = Math.min(lastTemp - 1, -now.getTime())
  return {
    id: crypto.randomUUID(), kind, state: 'waiting', at: now.toISOString(), written_on: isoLocal(now), label: label.slice(0, 200), fields, before: {},
    ...(kind === 'add_task' || kind === 'add_note' ? { temp: lastTemp } : {}), ...more,
  }
}

export async function queue(op: Op): Promise<void> {
  await change((now) => [...now, op])
  if (!isOffline()) void flushOutbox()
}

/** The server's id of something, or the queued change that adds it. */
export function whereIs(id: number): { target: number } | { target_op: string } | null {
  if (id > 0) return { target: id }
  const op = ops.find((o) => o.temp === id)
  return op ? (op.target ? { target: op.target } : { target_op: op.id }) : null
}

const wire = ({ id, kind, fields, before, target, target_op, written_on }: Op) => ({ id, kind, fields, before, target, target_op, written_on })

/** Adds something at once. When no answer comes, it is kept and sent again with the same id, so it can't end up there twice. */
export async function addNow(kind: 'add_task' | 'add_note', label: string, fields: Record<string, unknown>): Promise<{ id: number; queued?: boolean }> {
  const op = makeOp(kind, label, fields)
  if (!isOffline() && !ops.some((o) => o.state === 'waiting')) {
    try {
      const { results } = await api.post<{ results: Answer[] }>('/api/sync', { ops: [wire(op)] })
      if (results[0].status === 'done') return { id: results[0].id! }
      if (results[0].status === 'refused') throw new ApiError(400, results[0].message ?? "That couldn't be added.")
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 0) throw e
    }
  }
  await queue(op)
  return { id: op.temp!, queued: true }
}

/** Changes something at once, or keeps the change. `before`: what those fields were when the person changed them. */
export async function editNow(kind: 'edit_task' | 'edit_note', id: number, label: string, fields: Record<string, unknown>, before: Record<string, unknown>, direct: (id: number) => Promise<unknown>) {
  const at = whereIs(id)
  if (!at) throw new PlainError('That was just saved. Open it again to change it.')
  const added = 'target_op' in at ? ops.find((o) => o.id === at.target_op) : undefined
  const later = () => queue(makeOp(kind, added?.label ?? label, fields, { before, ...at }))
  if (!canQueue()) return direct(id)
  if (isOffline() || 'target_op' in at || ops.some((o) => o.state === 'waiting')) return later()
  try {
    return await direct(at.target)
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return later()
    throw e
  }
}

export interface Sorted {
  op: Op
  status: 'done' | 'again' | 'unsure' | 'refused'
  result?: ChatResult
  message?: string
}
const sorted = new Set<(s: Sorted) => void>()
/** Hears about each message that has been dealt with, to put the reply under it (chat/ChatSessionContext.tsx). */
export function onSorted(l: (s: Sorted) => void) {
  sorted.add(l)
  return () => {
    sorted.delete(l)
  }
}

async function sendMessage(op: Op): Promise<Answer> {
  const got = await api.post<{ status: 'done' | 'again' | 'busy' | 'unsure'; result?: ChatResult }>('/api/sync/message', { id: op.id, written_on: op.written_on, message: op.fields })
  if (got.status === 'busy') return { op: op.id, status: 'busy' }
  // A question, or something it may not do: nothing was saved, and the reply says why.
  const blocked = got.result?.intent === 'blocked' ? got.result.answer : undefined
  const status = blocked ? 'refused' : got.status
  sorted.forEach((l) => l({ op, status, result: got.result, message: blocked }))
  return { op: op.id, status, message: blocked }
}

async function send(): Promise<void> {
  for (;;) {
    const batch = nextBatch(ops)
    if (!batch.length || isOffline() || !user) return
    const mine = user
    let answers: Answer[]
    try {
      answers = batch[0].kind === 'message' ? [await sendMessage(batch[0])] : (await api.post<{ results: Answer[] }>('/api/sync', { ops: batch.map(wire) })).results
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      // No answer, or trouble on the server's side: everything stays as it is and is sent again in a while.
      if (status === 0 || status === 401 || status === 429 || status >= 500) return again(60_000)
      // It will never be taken like this (used up, too long): that one waits for the person.
      answers = [{ op: batch[0].id, status: 'refused', message: (e as ApiError).message }]
    }
    if (user !== mine) return
    await change((now) => settle(now, answers))
    if (answers.some((a) => a.status === 'busy')) return again(15_000)
  }
}

function again(ms: number) {
  window.clearTimeout(retry)
  retry = window.setTimeout(() => void flushOutbox(), ms)
}

/** Sends what is waiting, then loads the lists again. One at a time, whichever tab asks. */
export function flushOutbox(): Promise<void> {
  if (!user || !canQueue() || !ops.some((o) => o.state === 'waiting') || isOffline()) return Promise.resolve()
  sending ??= alone('confia-outbox-send', async () => {
    const kept = await vaultGet<Op[]>(user!, NAME)
    if (kept) show([...ops.filter((o) => o.state === 'sent'), ...kept]) // another tab may have sent some meanwhile
    await send()
    if (!ops.some((o) => o.state === 'sent')) return
    await Promise.all(['tasks', 'notes', 'lists', 'people', 'boards', 'initiatives'].map((key) => client?.invalidateQueries({ queryKey: [key], refetchType: 'all' })))
    show(ops.filter((o) => o.state !== 'sent'))
  })
    .catch(() => again(60_000))
    .finally(() => {
      sending = null
    })
  return sending
}

// ---- what the person decides (components/OutboxStrip.tsx) ----

/** Throws one away, and the changes to something it would have added. */
export const dropOp = (id: string) => change((now) => now.filter((o) => o.id !== id && o.target_op !== id))

/** Sends it again: over what somebody else wrote when it clashed, as something new when it wasn't clear whether it had been saved. */
export async function sendAgain(id: string) {
  await change((now) => now.map((o) => (o.id === id ? { ...o, state: 'waiting', before: o.now ? { ...o.before, ...o.now } : o.before, now: undefined, message: undefined, ...(o.state === 'unsure' ? { id: crypto.randomUUID() } : {}) } : o)))
  await flushOutbox()
}

/** Something added here that hasn't been sent yet: deleting it is just not sending it. False when it may have been sent already. */
export async function dropAdded(temp: number): Promise<boolean> {
  const op = ops.find((o) => o.temp === temp && o.state === 'waiting')
  if (!op || sending) return false
  await dropOp(op.id)
  return true
}
