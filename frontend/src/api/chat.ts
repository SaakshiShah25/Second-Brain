import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from './client'
import { plainDetail } from '../lib/plainWords'
import { todayIso } from '../lib/dueReminder'
import type { ChatMessage, ChatResult } from './types'

// Invalidated on every successful capture-intent save, since a note can
// create a note/task the Today and Notes pages should reflect next time
// they're viewed.
export function useInvalidateOnCapture() {
  const queryClient = useQueryClient()
  return () => {
    // refetchType 'all': Today and Notes aren't on screen while you're in the chat, and by default only
    // on-screen lists are refreshed - so they would show the old list for a moment when you opened them.
    queryClient.invalidateQueries({ queryKey: ['tasks'], refetchType: 'all' })
    queryClient.invalidateQueries({ queryKey: ['notes'], refetchType: 'all' })
    queryClient.invalidateQueries({ queryKey: ['people'], refetchType: 'all' })
    queryClient.invalidateQueries({ queryKey: ['boards'] })
  }
}

export interface ChatBody {
  // Made here for every message: what became of it can be asked for when the connection drops (whatBecameOf).
  id?: string
  text: string
  history: ChatMessage[]
  geoLat?: number | null
  geoLng?: number | null
  // The category picked for this note in the input bar (null/absent: decide automatically).
  initiativeId?: number | null
  // Said inside a space (its own chat): saved there, and a question looks there first.
  spaceId?: number | null
  // Skip the "note or question?" decision and save the text as a note.
  asNote?: boolean
  // The Today box: save what was typed or said, never answer a question (the server tells questions to go to Home).
  saveOnly?: boolean
}

const pause = (ms: number) => new Promise((done) => window.setTimeout(done, ms))
const PATIENCE_MS = 90_000

/** The connection dropped before the answer came. The server finishes the work all the same, so ask it what came of the message:
 *  its answer, or null when it never got there (or nobody could be reached for a while). */
export async function whatBecameOf(id: string, signal?: AbortSignal): Promise<ChatResult | null> {
  const until = Date.now() + PATIENCE_MS
  while (Date.now() < until) {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError')
    try {
      const got = await api.get<{ state: 'working' | 'done' | 'failed' | 'unknown'; result?: ChatResult; detail?: string }>(`/api/chat/sent/${id}`)
      if (got.state === 'done') return got.result!
      if (got.state === 'failed') throw new ApiError(500, plainDetail(500, got.detail))
      if (got.state === 'unknown') return null
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 0) throw err
      await pause(3000)
    }
  }
  return null
}

/** Stop: the server is told too, or it would carry on and save the note. */
export const stopMessage = (id: string) => void api.post(`/api/chat/sent/${id}/stop`).catch(() => {})

// `signal` lets the caller cancel an in-flight send (the Stop button) -
// see api/client.ts's api.post. `onStage` fires as the backend's SSE
// stream (/api/chat/stream, api/routers/chat.py) reports progress
// ("moderating" -> "classifying" -> "extracting"/"thinking" ->
// "saving") - ChatPage.tsx feeds it to TypingIndicator so the UI shows
// what's actually happening instead of a bare spinner, which matters
// since a slow extraction call can run 40s+ (see the 2026-10 timing
// instrumentation in api/routers/capture.py).
export function useChat() {
  const invalidate = useInvalidateOnCapture()
  return useMutation({
    meta: { handlesOwnErrors: true }, // the chat screen shows these failures itself
    mutationFn: ({
      body,
      signal,
      onStage,
    }: {
      body: ChatBody
      signal?: AbortSignal
      onStage?: (stage: string) => void
    }) =>
      api.postStream<ChatResult>(
        '/api/chat/stream',
        { id: body.id, text: body.text, history: body.history, geo_lat: body.geoLat, geo_lng: body.geoLng, initiative_id: body.initiativeId ?? null, space_id: body.spaceId ?? null, as_note: body.asNote ?? false, save_only: body.saveOnly ?? false, today: todayIso() },
        onStage ?? (() => {}),
        signal,
      ),
    onSuccess: (result) => {
      if (result.intent === 'capture' && result.status === 'saved') invalidate()
    },
  })
}
