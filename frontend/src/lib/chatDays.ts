import type { ChatMessage } from '../api/types'
import { isoLocal } from './dates'

export interface ChatDay {
  key: string
  label: string // '' when the day of these messages can't be known: no heading is shown for them
  items: { message: ChatMessage; index: number }[] // `index` is the message's place in the whole chat
}

/** When the to-dos and notes a chat reply saved were created, by id - the server's own record. */
export interface SavedTimes {
  tasks: Map<number, string>
  notes: Map<number, string>
}

/** "Today · Fri 27 Nov 2026", "Yesterday · Thu 26 Nov 2026", "Wed 25 Nov 2026": always the exact date. */
export function chatDayLabel(sentAt: Date, now: Date = new Date()): string {
  const date = sentAt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(',', '')
  if (isoLocal(sentAt) === isoLocal(now)) return `Today · ${date}`
  if (isoLocal(sentAt) === isoLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `Yesterday · ${date}`
  return date
}

const dayOf = (iso: string | null | undefined): string | null => {
  const at = iso ? new Date(iso) : null
  return at && !Number.isNaN(at.getTime()) ? isoLocal(at) : null
}

// A reply saved before times were recorded still names what it saved, and those records know when they were made.
function recordedDay(message: ChatMessage, saved: SavedTimes): string | null {
  for (const part of message.capture?.parts ?? []) {
    for (const task of part.tasks_created) {
      const day = dayOf(saved.tasks.get(task.id))
      if (day) return day
    }
    const day = part.interaction_id == null ? null : dayOf(saved.notes.get(part.interaction_id))
    if (day) return day
  }
  return null
}

/** Each message's day (YYYY-MM-DD), or null when it truly can't be known. Never a guess: the time it was sent; else the
 *  creation time of what it saved (and so of the message that asked for it); else, between two messages of one same day,
 *  that day. */
function messageDays(messages: ChatMessage[], saved: SavedTimes): (string | null)[] {
  const days = messages.map((m) => dayOf(m.at) ?? recordedDay(m, saved))
  days.forEach((day, i) => {
    if (!day && messages[i].role === 'user' && messages[i + 1]?.role === 'assistant' && messages[i + 1].capture) days[i] = days[i + 1]
  })
  let lastKnown = -1
  days.forEach((day, i) => {
    if (!day) return
    if (lastKnown >= 0 && days[lastKnown] === day) for (let j = lastKnown + 1; j < i; j++) days[j] = day
    lastKnown = i
  })
  return days
}

/** The chat split where the day changes. */
export function groupChatByDay(messages: ChatMessage[], saved: SavedTimes, now: Date = new Date()): ChatDay[] {
  const when = messageDays(messages, saved)
  const groups: ChatDay[] = []
  let current: string | null | undefined
  messages.forEach((message, index) => {
    const day = when[index]
    if (day !== current) {
      current = day
      const [y, m, d] = (day ?? '').split('-').map(Number)
      groups.push({ key: `${day ?? 'undated'}-${index}`, label: day ? chatDayLabel(new Date(y, m - 1, d), now) : '', items: [] })
    }
    groups[groups.length - 1].items.push({ message, index })
  })
  return groups
}
