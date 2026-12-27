import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from './client'
import type { ChatMessage, ChatResult } from './types'

// Invalidated on every successful capture-intent save, since a note can
// create a note/task the Today and Notes pages should reflect next time
// they're viewed.
function useInvalidateOnCapture() {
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
        { text: body.text, history: body.history, geo_lat: body.geoLat, geo_lng: body.geoLng, initiative_id: body.initiativeId ?? null, space_id: body.spaceId ?? null, as_note: body.asNote ?? false, save_only: body.saveOnly ?? false },
        onStage ?? (() => {}),
        signal,
      ),
    onSuccess: (result) => {
      if (result.intent === 'capture' && result.status === 'saved') invalidate()
    },
  })
}
