import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isOffline } from '../lib/connection'
import { addNow, canQueue, dropAdded, editNow, useOutbox } from '../lib/outbox'
import { withNotes } from '../lib/outboxRules'
import { api, ApiError } from './client'
import { useInitiatives } from './initiatives'
import type { Interaction } from './types'
import { wentWell } from '../lib/wentWell'

export function useNotes() {
  const ops = useOutbox()
  const { data: spaces } = useInitiatives()
  const query = useQuery({
    queryKey: ['notes'],
    queryFn: () => api.get<Interaction[]>('/api/notes'),
  })
  // What was written with no internet and isn't on the server yet shows as if it were.
  const data = useMemo(() => (query.data && ops.length ? withNotes(query.data, ops, spaces ?? []) : query.data), [query.data, ops, spaces])
  return { ...query, data } as typeof query
}

export function useCreateNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { raw_text: string; initiative_id: number | null }) => (canQueue() ? addNow('add_note', body.raw_text, body) : api.post<{ id: number }>('/api/notes', body)),
    onSuccess: () => {
      wentWell()
      return queryClient.invalidateQueries({ queryKey: ['notes'] })
    },
  })
}

export function useUpdateInteraction() {
  const queryClient = useQueryClient()
  return useMutation({
    // `was`: the wording before the first of the editor's saves (pages/NotePage.tsx).
    mutationFn: ({ interactionId, fields, was: wording }: { interactionId: number; fields: Record<string, unknown>; was?: string }) => {
      const was = queryClient.getQueryData<Interaction[]>(['notes'])?.find((n) => n.id === interactionId) as Record<string, unknown> | undefined
      const before = was ? Object.fromEntries(Object.keys(fields).map((k) => [k, was[k] ?? null])) : {}
      return editNow('edit_note', interactionId, String(was?.raw_text ?? fields.raw_text ?? 'A note'), fields, before, (at) => api.patch(`/api/notes/${at}`, wording === undefined ? fields : { ...fields, was: wording }))
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes'] })
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['people'] }) // a person's page lists the notes they are in
    },
  })
}

export function useDeleteInteraction() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (interactionId: number) => {
      if (interactionId < 0) {
        if (await dropAdded(interactionId)) return
        throw new ApiError(400, 'It is just being saved. Try again in a moment.')
      }
      if (isOffline()) throw new ApiError(0, 'Deleting needs a connection. The note is still there.')
      return api.delete(`/api/notes/${interactionId}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes'] })
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['people'] }) // a person's page lists the notes they are in
    },
  })
}
