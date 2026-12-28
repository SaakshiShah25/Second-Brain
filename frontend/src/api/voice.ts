import { useMutation } from '@tanstack/react-query'
import { api } from './client'

// Just returns the transcript - ChatPage.tsx puts it in the text input
// for the user to review/edit rather than auto-sending it, and from
// there it goes through the same unified /api/chat send as typed text.
export function useTranscribe() {
  return useMutation({
    meta: { handlesOwnErrors: true }, // the chat screen shows these failures itself
    mutationFn: ({ blob, spaceId }: { blob: Blob; spaceId?: number | null }) => {
      const formData = new FormData()
      formData.append('file', blob, 'recording.webm')
      if (spaceId) formData.append('space_id', String(spaceId)) // refused for a Private space
      return api.post<{ transcript: string }>('/api/transcribe', formData)
    },
  })
}
