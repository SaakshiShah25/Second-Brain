import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

// Mirrors api/routers/feedback.py.
export type FeedbackKind = 'rating' | 'issue' | 'snooze'

export interface FeedbackBody {
  kind: FeedbackKind
  rating?: number
  tags?: string[]
  message?: string
  screen?: string
  context?: Record<string, string | undefined>
}

// Whether to show the "How is MyConfía working for you?" card now (asked once per account, not per device).
export function useRatingPrompt() {
  return useQuery({
    queryKey: ['feedback', 'prompt'],
    // Never an error popup: asking for a rating is optional, so a server that doesn't know this yet just means "no".
    queryFn: () => api.get<{ ask: boolean }>('/api/feedback/prompt').catch(() => ({ ask: false })),
    retry: false,
    enabled: false, // asked when something went well (components/FeedbackMoment.tsx), not on every start
  })
}

export function useSendFeedback() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: FeedbackBody) => api.post<{ ok: boolean }>('/api/feedback', body),
    onSuccess: (_, body) => {
      if (body.kind !== 'issue') queryClient.setQueryData(['feedback', 'prompt'], { ask: false })
    },
  })
}
