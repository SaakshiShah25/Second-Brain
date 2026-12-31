import type { ChatMessage } from '../api/types'

// The chats kept on this device and on the account. The rules only, so they can be tested (tests/conversations.test.ts);
// chat/ChatSessionContext.tsx does the storing and sending.

export interface Conversation {
  id: string
  title: string // '' until it has a first message or a name of its own
  named: boolean // the person gave it its name, so it no longer follows the first message
  space: number | null // the space being talked about (0 = Others)
  messages: ChatMessage[] | null // null: on the account, not fetched to this device yet
  count: number
  updatedAt: string
  version: number // what the account has; 0 = only on this device
  dirty: boolean // changed here since
}

export const LONG = 80 // from here a fresh chat is suggested
const MOST = 300 // the oldest messages of a longer chat are let go (what they saved stays saved)

export function newConversation(space: number | null = null, id: string = crypto.randomUUID()): Conversation {
  return { id, title: '', named: false, space, messages: [], count: 0, updatedAt: new Date().toISOString(), version: 0, dirty: false }
}

export function titleOf(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === 'user' && !m.private)?.content.replace(/\s+/g, ' ').trim() ?? ''
  if (first.length <= 48) return first
  const cut = first.slice(0, 48)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 24))}…`
}

export function withMessages(c: Conversation, messages: ChatMessage[]): Conversation {
  const kept = messages.slice(-MOST)
  return { ...c, messages: kept, count: kept.length, title: c.named ? c.title : c.title || titleOf(kept), updatedAt: new Date().toISOString(), dirty: true }
}

const key = (m: ChatMessage) => `${m.at ?? ''}|${m.role}|${m.content.slice(0, 80)}`

/** Two devices wrote in the same chat: everything said on both, in the order it was said. This device's copy of a message wins. */
export function mergeMessages(here: ChatMessage[], there: ChatMessage[]): ChatMessage[] {
  const mine = new Map(here.map((m) => [key(m), m]))
  const seen = new Set<string>()
  const all = [...there, ...here].flatMap((m) => {
    const k = key(m)
    if (seen.has(k)) return []
    seen.add(k)
    return [mine.get(k) ?? m]
  })
  return all.map((m, i) => ({ m, i })).sort((a, b) => (a.m.at ?? '').localeCompare(b.m.at ?? '') || a.i - b.i).map(({ m }) => m)
}

export interface Listed {
  id: string
  title: string
  message_count: number
  space_id: number | null
  version: number
  updated_at: string
}

/** The account's list put together with this device's: new ones appear, ones deleted elsewhere go, ones changed elsewhere are fetched when opened. */
export function withListed(here: Conversation[], listed: Listed[]): Conversation[] {
  const there = new Map(listed.map((l) => [l.id, l]))
  const kept = here.flatMap((c) => {
    const l = there.get(c.id)
    there.delete(c.id)
    if (!l) return c.version > 0 && !c.dirty ? [] : [c]
    if (l.version === c.version || c.dirty) return [c]
    return [{ ...c, title: l.title, space: l.space_id, count: l.message_count, updatedAt: l.updated_at, version: l.version, messages: null }]
  })
  const added = [...there.values()].map((l): Conversation => ({ id: l.id, title: l.title, named: true, space: l.space_id, messages: null, count: l.message_count, updatedAt: l.updated_at, version: l.version, dirty: false }))
  return [...kept, ...added]
}

export const newestFirst = (all: Conversation[]) => [...all].filter((c) => c.count > 0).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
