import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from '../api/client'
import type { ChatMessage } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { toast } from '../components/Toast'
import { isOffline } from '../lib/connection'
import { mergeMessages, newConversation, newestFirst, withListed, withMessages, type Conversation, type Listed } from '../lib/conversations'
import { onSorted, type Sorted } from '../lib/outbox'
import { formatSavedMessage } from '../lib/savedMessage'

// One chat for everything, and as many more as the person starts. They are kept on this device, and on the account (encrypted) so another
// device has them too. Notes and to-dos are saved by themselves and don't depend on any of this.
const listKey = (user: string) => `confia:chats:${user}`
const chatKey = (user: string, id: string) => `confia:chat:${user}:${id}`
const OLD = 'confia:chat-messages:' // before chats could be named: Home's, and one for each space

type Updater = ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])
interface ChatSession {
  current: Conversation
  messages: ChatMessage[]
  setMessages: (updater: Updater) => void
  space: number | null
  setSpace: (space: number | null) => void
  chats: Conversation[] // newest first
  open: (id: string) => void
  start: () => void
  rename: (id: string, title: string) => void
  remove: (id: string) => Promise<void>
}
const ChatSessionContext = createContext<ChatSession | null>(null)

// The reply to something written with no internet, once it has been sorted.
function replyTo({ status, result, message }: Sorted): ChatMessage {
  const base = { role: 'assistant' as const, at: new Date().toISOString() }
  const saved = result?.intent === 'capture' ? result : result?.intent === 'command' ? result.capture : undefined
  if (status === 'done' && saved) return { ...base, content: formatSavedMessage(saved), capture: saved, ...(result && 'private' in result && result.private ? { private: true } : {}) }
  if (status === 'done' && result?.intent === 'ask') return { ...base, content: result.answer, ...(result.sources?.length ? { sources: result.sources } : {}), ...(result.private ? { private: true } : {}) }
  const content =
    status === 'again' ? 'Saved.' : status === 'unsure' ? 'The connection dropped while this was being sorted. Look whether it is saved: the strip at the top lets you send it again.' : message ?? (result && 'answer' in result ? result.answer : 'Saved.')
  return { ...base, content, status: true }
}

interface Kept {
  current: string
  chats: Conversation[]
}

function readKept(user: string): Kept {
  const parse = <T,>(key: string, none: T): T => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? none
    } catch {
      return none
    }
  }
  const kept = parse<Kept | null>(listKey(user), null)
  if (kept?.chats?.length) {
    // A chat whose messages are gone from this device is fetched from the account when it is opened.
    const chats = kept.chats.map((c) => ({ ...c, messages: parse<ChatMessage[] | null>(chatKey(user, c.id), c.version > 0 ? null : []) }))
    return { current: kept.current, chats }
  }
  // The first time: what was said in the old chats, one of these for each.
  const chats: Conversation[] = []
  let current = ''
  for (const key of Object.keys(localStorage)) {
    if (key !== `${OLD}${user}` && !key.startsWith(`${OLD}${user}:space-`)) continue
    const messages = parse<ChatMessage[]>(key, [])
    if (!Array.isArray(messages) || !messages.length) continue
    const space = key.includes(':space-') ? Number(key.split(':space-')[1]) : null
    const chat = { ...withMessages(newConversation(space), messages), updatedAt: messages[messages.length - 1].at ?? new Date(0).toISOString() }
    chats.push(chat)
    if (space === null) current = chat.id
  }
  if (!current) {
    const fresh = newConversation()
    chats.push(fresh)
    current = fresh.id
  }
  return { current, chats }
}

// Mounted once around the signed-in screens (App.tsx), not per page, so leaving the chat and coming back doesn't lose it.
export function ChatSessionProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? ''
  // The ref always holds the newest version, so two quick writes build on each other; the counter only draws the screen again.
  const store = useRef<{ user: string; kept: Kept } | null>(null)
  const [, redraw] = useState(0)
  const timer = useRef<number | undefined>(undefined)
  const sending = useRef(false)
  const onAccount = useRef(true) // false until the database has a place for chats
  if (store.current?.user !== userId) store.current = { user: userId, kept: userId ? readKept(userId) : { current: 'none', chats: [newConversation(null, 'none')] } }
  const kept = () => store.current!.kept

  // Written to the device on every real change, never from an effect: an effect once ran with the still-empty first state and wiped the
  // saved conversation. A full or blocked storage is ignored - the chat still works until the app is closed.
  function put(next: Kept, changed: string[] = []) {
    store.current!.kept = next
    if (userId)
      try {
        localStorage.setItem(listKey(userId), JSON.stringify({ current: next.current, chats: next.chats.map(({ messages: _, ...c }) => c) }))
        for (const id of changed) {
          const chat = next.chats.find((c) => c.id === id)
          if (chat?.messages) localStorage.setItem(chatKey(userId, id), JSON.stringify(chat.messages))
          else localStorage.removeItem(chatKey(userId, id))
        }
      } catch {
        // ignore - see above
      }
    redraw((n) => n + 1)
  }
  const edit = (id: string, how: (c: Conversation) => Conversation, keepMessages = false) => put({ ...kept(), chats: kept().chats.map((c) => (c.id === id ? how(c) : c)) }, keepMessages ? [] : [id])

  function later(ms = 1500) {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void send(), ms)
  }

  // Each changed chat goes to the account whole, with the version it was built on. Changed there meanwhile: the two are put together.
  async function send() {
    if (sending.current || !onAccount.current || !userId || isOffline()) return
    sending.current = true
    const mine = userId
    try {
      for (const c of kept().chats.filter((x) => x.dirty && x.count > 0 && x.messages)) {
        const body = { title: c.title.slice(0, 120), messages: c.messages, space_id: c.space || null, version: c.version }
        try {
          const { version } = await api.put<{ version: number }>(`/api/conversations/${c.id}`, body)
          if (store.current?.user !== mine) return
          edit(c.id, (now) => ({ ...now, version, dirty: now.messages !== c.messages || now.title !== c.title || now.space !== c.space }), true)
        } catch (e) {
          if (store.current?.user !== mine) return
          const status = e instanceof ApiError ? e.status : 0
          if (status === 409) {
            const there = await api.get<{ messages: ChatMessage[]; version: number }>(`/api/conversations/${c.id}`)
            edit(c.id, (now) => ({ ...withMessages(now, mergeMessages(now.messages ?? [], there.messages ?? [])), version: there.version }))
            later()
          } else if (status === 404) {
            // Deleted on another device while it was being written in here: what is here goes on as a chat of its own.
            const id = crypto.randomUUID()
            const now = kept()
            put({ current: now.current === c.id ? id : now.current, chats: now.chats.map((x) => (x.id === c.id ? { ...x, id, version: 0 } : x)) }, [c.id, id])
            later()
          } else if (status === 503) {
            onAccount.current = false
            return
          } else if (status !== 413) return later(60_000)
          else edit(c.id, (now) => ({ ...now, dirty: false }), true)
        }
      }
    } catch {
      later(60_000)
    } finally {
      sending.current = false
    }
  }

  async function fetchMessages(id: string) {
    try {
      const got = await api.get<{ title: string; messages: ChatMessage[]; space_id: number | null; version: number }>(`/api/conversations/${id}`)
      edit(id, (c) => ({ ...c, title: got.title, space: got.space_id, version: got.version, messages: mergeMessages(c.messages ?? [], got.messages ?? []), count: got.messages?.length ?? 0 }))
    } catch {
      toast('That chat couldn’t be loaded. Check your connection and open it again.', 4000)
    }
  }

  async function look() {
    if (!userId || isOffline()) return
    try {
      const got = await api.get<{ ready: boolean; conversations: Listed[] }>('/api/conversations')
      onAccount.current = got.ready
      if (!got.ready || store.current?.user !== userId) return
      const before = kept()
      const chats = withListed(before.chats, got.conversations)
      let current = before.current
      if (!chats.some((c) => c.id === current)) {
        const fresh = newConversation()
        chats.push(fresh)
        current = fresh.id
      }
      put({ current, chats })
      const showing = chats.find((c) => c.id === current)
      if (showing && !showing.messages) await fetchMessages(current)
      void send()
    } catch {
      // asked again when the app is next looked at
    }
  }

  const latest = useRef({ look, send, edit })
  latest.current = { look, send, edit }
  useEffect(() => {
    if (!userId) return
    void latest.current.look()
    const onSeen = () => (document.visibilityState === 'visible' ? void latest.current.look() : void latest.current.send())
    document.addEventListener('visibilitychange', onSeen)
    window.addEventListener('online', onSeen)
    return () => {
      document.removeEventListener('visibilitychange', onSeen)
      window.removeEventListener('online', onSeen)
    }
  }, [userId])

  useEffect(
    () =>
      onSorted((s) => {
        // Said wherever the person is by now: a note that looked lost was saved after all. (The to-dos page shows it itself.)
        const saved = s.status === 'again' || (s.status === 'done' && (s.result?.intent === 'capture' || s.result?.intent === 'command'))
        if (saved && !(s.op.chat === undefined && window.location.pathname === '/today')) toast(`Saved: ${s.op.label.length > 32 ? `${s.op.label.slice(0, 31).trimEnd()}…` : s.op.label}`, 4500)
        const chat = store.current?.kept.chats.find((c) => c.messages?.some((m) => m.waiting === s.op.id))
        if (!chat) return // written in the to-do page's box, which has no conversation
        latest.current.edit(chat.id, (c) => withMessages(c, c.messages!.flatMap((m) => (m.waiting === s.op.id ? [{ ...m, waiting: undefined }, replyTo(s)] : [m]))))
        void latest.current.send()
      }),
    [],
  )

  const now = kept()
  const current = now.chats.find((c) => c.id === now.current) ?? now.chats[0]
  const value: ChatSession = {
    current,
    messages: current.messages ?? [],
    setMessages: (updater) => {
      edit(current.id, (c) => withMessages(c, typeof updater === 'function' ? updater(c.messages ?? []) : updater))
      later()
    },
    space: current.space,
    setSpace: (space) => {
      if (space === kept().chats.find((c) => c.id === kept().current)?.space) return
      edit(kept().current, (c) => ({ ...c, space, dirty: c.count > 0 }), true)
      later()
    },
    chats: newestFirst(now.chats),
    open: (id) => {
      put({ ...kept(), current: id })
      if (!kept().chats.find((c) => c.id === id)?.messages) void fetchMessages(id)
    },
    start: () => {
      if (!current.count) return
      const empty = kept().chats.find((c) => c.count === 0)
      const fresh = empty ? { ...empty, space: null } : newConversation()
      put({ current: fresh.id, chats: [...kept().chats.filter((c) => c.id !== fresh.id), fresh] }, [fresh.id])
    },
    rename: (id, title) => {
      edit(id, (c) => ({ ...c, title: title.trim() || c.title, named: true, dirty: true }), true)
      later(0)
    },
    remove: async (id) => {
      const chat = kept().chats.find((c) => c.id === id)
      if (chat && chat.version > 0) await api.delete(`/api/conversations/${id}`)
      const chats = kept().chats.filter((c) => c.id !== id)
      let at = kept().current
      if (at === id) {
        const fresh = newConversation()
        chats.push(fresh)
        at = fresh.id
      }
      put({ current: at, chats }, [id])
    },
  }
  return <ChatSessionContext.Provider value={value}>{children}</ChatSessionContext.Provider>
}

export function useChatSession(): ChatSession {
  const ctx = useContext(ChatSessionContext)
  if (!ctx) throw new Error('useChatSession must be used within a ChatSessionProvider')
  return ctx
}
