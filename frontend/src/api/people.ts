import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'
import type { CapturedPerson, LastConversation, PeopleResponse, PersonAnswer, PersonBrief, PersonFact, PersonProfile, PersonRow } from './types'

// People: who notes and to-dos involve (api/routers/people.py).

export function usePeople() {
  return useQuery({ queryKey: ['people'], queryFn: () => api.get<PeopleResponse>('/api/people') })
}

// You -> What I remember: every current fact, by person.
export function useMemory() {
  return useQuery({
    queryKey: ['people', 'memory'],
    queryFn: () => api.get<{ id: number; name: string; relation: string; facts: PersonFact[] }[]>('/api/people/memory'),
  })
}

export function usePerson(id: number) {
  return useQuery({ queryKey: ['people', id], queryFn: () => api.get<PersonProfile>(`/api/people/${id}`), retry: false })
}

// Loads only when asked (the sheet is open) - nothing is fetched for every row of the list.
export function useLastConversation(id: number, enabled: boolean) {
  return useQuery({
    queryKey: ['people', id, 'last-conversation'],
    queryFn: () => api.get<LastConversation>(`/api/people/${id}/last-conversation`),
    enabled,
    retry: false,
  })
}

// "Before you meet": one AI summary (counted as one question for the day; asking again with nothing changed is free).
// Read again each time the sheet opens (the server answers at once when nothing has changed); what it said the last time shows meanwhile.
export function useBrief(id: number) {
  return useQuery({
    queryKey: ['recap', id],
    queryFn: () => api.post<PersonBrief>(`/api/people/${id}/brief`, {}),
    meta: { handlesOwnErrors: true }, // "today's allowance is used" is shown in the card
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  })
}

// A question asked on one person's page.
export function useAskPerson() {
  return useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: ({ id, question }: { id: number; question: string }) => api.post<PersonAnswer>(`/api/people/${id}/ask`, { question }),
  })
}

function useRefresh() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: ['people'] })
}

export function useAddPerson() {
  const refresh = useRefresh()
  return useMutation({
    meta: { handlesOwnErrors: true }, // "you already have Priya" is shown in the form
    mutationFn: (body: { name: string; relation: string }) => api.post<PersonRow>('/api/people', body),
    onSuccess: refresh,
  })
}

export function useUpdatePerson() {
  const refresh = useRefresh()
  return useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: ({ id, ...fields }: { id: number; name: string; relation: string; role: string; company: string }) =>
      api.patch<PersonRow>(`/api/people/${id}`, fields),
    onSuccess: refresh,
  })
}

export function useRemovePerson() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: number) => api.delete(`/api/people/${id}`), onSuccess: refresh })
}

export function useMergePerson() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, into }: { id: number; into: number }) => api.post<PersonRow>(`/api/people/${id}/merge`, { into }),
    onSuccess: refresh,
  })
}

export function useAddFact() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, text }: { id: number; text: string }) => api.post(`/api/people/${id}/facts`, { text }),
    onSuccess: refresh,
  })
}

export function useDeleteFact() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (factId: number) => api.delete(`/api/people/facts/${factId}`), onSuccess: refresh })
}

export function useEditFact() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, text, since }: { id: number; text?: string; since?: string }) => api.patch(`/api/people/facts/${id}`, { text, since }), onSuccess: refresh })
}

// "That wasn't about them": the note or to-do stays, only the link goes (and anything learned from that note).
export function useUnlinkPerson() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, noteIds = [], taskIds = [] }: { id: number; noteIds?: number[]; taskIds?: number[] }) =>
      api.post(`/api/people/${id}/unlink`, { note_ids: noteIds, task_ids: taskIds }),
    onSuccess: refresh,
  })
}

// The answer to "which Priya?" / "add Ravi to People?".
export function useAnswerPerson() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ pendingId, action, personId }: { pendingId: number; action: 'link' | 'create' | 'dismiss' | 'update'; personId?: number }) =>
      api.post<{ ok: boolean; person?: CapturedPerson }>(`/api/people/pending/${pendingId}`, { action, person_id: personId }),
    onSettled: refresh, // also after "already answered", so the question disappears
  })
}
