import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ChatMessage } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { toast } from '../components/Toast'
import { onSorted, type Sorted } from '../lib/outbox'
import { formatSavedMessage } from '../lib/savedMessage'

// Browser-local only, deliberately not sent to the backend - this is just the visible chat transcript (bubbles), not the
// notes and to-dos, which are saved on the server regardless of this. Kept per signed-in user, so a second account on the
// same device never sees the first one's conversation, and per space: each space has its own chat, and Home has one.
function storageKey(userId: string, spaceId: number | null) {
  return `confia:chat-messages:${userId}${spaceId === null ? '' : `:space-${spaceId}`}`
}

type Updater = ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])
interface ChatSessionContextValue {
  read: (spaceId: number | null) => ChatMessage[]
  write: (spaceId: number | null, updater: Updater) => void
}

const ChatSessionContext = createContext<ChatSessionContextValue | null>(null)
const NONE: ChatMessage[] = []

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

// Mounted once around the signed-in screens (App.tsx), not per page, so leaving a chat and coming back doesn't lose it.
export function ChatSessionProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  // The conversations opened since the app started, by storage key. The ref always holds the newest version, so two quick
  // writes build on each other; the counter only makes the screen draw again.
  const open = useRef(new Map<string, ChatMessage[]>())
  const [, redraw] = useState(0)

  function read(spaceId: number | null): ChatMessage[] {
    if (!user) return NONE
    const key = storageKey(user.id, spaceId)
    const known = open.current.get(key)
    if (known) return known
    let found: ChatMessage[] = []
    try {
      found = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (!Array.isArray(found)) found = []
    } catch {
      found = []
    }
    open.current.set(key, found)
    return found
  }

  // Written to the device on every real change, never from an effect: an effect once ran with the still-empty first state and
  // wiped the saved conversation. A full or blocked storage is ignored - the chat still works until the app is closed.
  function write(spaceId: number | null, updater: Updater) {
    if (!user) return
    const key = storageKey(user.id, spaceId)
    const next = typeof updater === 'function' ? updater(read(spaceId)) : updater
    open.current.set(key, next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // ignore - see above
    }
    redraw((n) => n + 1)
  }

  const put = useRef(write)
  put.current = write
  useEffect(
    () =>
      onSorted((s) => {
        // Said wherever the person is by now: a note that looked lost was saved after all. (The to-dos page shows it itself.)
        const saved = s.status === 'again' || (s.status === 'done' && (s.result?.intent === 'capture' || s.result?.intent === 'command'))
        if (saved && !(s.op.chat === undefined && window.location.pathname === '/today')) toast(`Saved: ${s.op.label.length > 32 ? `${s.op.label.slice(0, 31).trimEnd()}…` : s.op.label}`, 4500)
        if (s.op.chat === undefined) return // written in the to-do page's box, which has no conversation
        put.current(s.op.chat, (all) => all.flatMap((m) => (m.waiting === s.op.id ? [{ ...m, waiting: undefined }, replyTo(s)] : [m])))
      }),
    [],
  )

  return <ChatSessionContext.Provider value={{ read, write }}>{children}</ChatSessionContext.Provider>
}

export function useChatSession(spaceId: number | null = null) {
  const ctx = useContext(ChatSessionContext)
  if (!ctx) throw new Error('useChatSession must be used within a ChatSessionProvider')
  return { messages: ctx.read(spaceId), setMessages: (updater: Updater) => ctx.write(spaceId, updater) }
}
