import type { ChatMessage } from '../api/types'

// The conversation so far goes to the AI with a question. What came out of a Private space, or went into one, stays out of it,
// together with the message that brought it up. Judged by what is Private now: an answer written from a space's notes while the space
// was still Smart stays behind too, once the space is made Private.
export function openHistory(messages: ChatMessage[], privateIds: Set<number>) {
  const shut = (id: number | null | undefined) => id != null && privateIds.has(id)
  const closed = messages.map((m) => !!m.private || !!m.waiting || !!m.capture?.parts.some((p) => shut(p.initiative_id)) || !!m.sources?.some((s) => shut(s.space_id)))
  return messages.filter((m, i) => !closed[i] && !(m.role === 'user' && closed[i + 1])).map(({ role, content }) => ({ role, content }))
}
