import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

// Recorded meetings (api/routers/meetings.py). Recording itself is lib/meetingRecorder.ts.

export interface MeetingPerson { id: number | null; name: string }
export interface Promise_ { what: string; due: string | null; who?: string; task_id?: number }

export interface MeetingRow {
  id: number
  status: 'recording' | 'working' | 'ready' | 'empty' | 'failed'
  date: string
  started_at: string
  seconds: number
  title: string
  place: string | null
  people: MeetingPerson[]
  checked: boolean // the person has said who it was with
}

export interface Meeting extends MeetingRow {
  space_id: number | null
  note_id: number | null
  text: string | null // the whole page as text, to send
  card: {
    title: string
    summary: string
    decisions: string[]
    mine: Promise_[]
    theirs: Promise_[]
    unclear: Promise_[] // promised, but it isn't clear by whom
    learned: { who: string; what: string }[]
  } | null
}

const busy = (m?: MeetingRow) => m?.status === 'working'

export const useMeetings = () =>
  useQuery({
    queryKey: ['meetings'],
    queryFn: () => api.get<{ ready: boolean; meetings: MeetingRow[] }>('/api/meetings'),
    refetchInterval: (q) => (q.state.data?.meetings.some(busy) ? 4000 : false),
  })

export const useMeeting = (id: number) =>
  useQuery({ queryKey: ['meetings', id], queryFn: () => api.get<Meeting>(`/api/meetings/${id}`), refetchInterval: (q) => (busy(q.state.data) ? 3000 : false) })

export const useTranscript = (id: number, enabled: boolean) =>
  useQuery({ queryKey: ['meetings', id, 'transcript'], queryFn: () => api.get<{ text: string }>(`/api/meetings/${id}/transcript`), enabled })

export const useMeetingMinutes = () =>
  useQuery({ queryKey: ['meetings', 'minutes'], meta: { handlesOwnErrors: true }, queryFn: () => api.get<{ limit: number; used: number; left: number | null }>('/api/meetings/minutes'), retry: false, staleTime: 0 })

/** Something done on a meeting's page; the answer is the page as it is now. */
export function useMeetingAction(id: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ path, body }: { path: 'people' | 'settle' | 'retry' | 'edit'; body?: unknown }) =>
      path === 'edit' ? api.patch<Meeting>(`/api/meetings/${id}`, body) : api.post<Meeting>(`/api/meetings/${id}/${path}`, body),
    onSuccess: (m) => {
      queryClient.setQueryData(['meetings', id], m)
      for (const key of ['tasks', 'people', 'notes']) queryClient.invalidateQueries({ queryKey: [key] })
      queryClient.invalidateQueries({ queryKey: ['meetings'], exact: true })
    },
  })
}

export function useDeleteMeeting() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, transcriptOnly }: { id: number; transcriptOnly?: boolean }) => api.delete(`/api/meetings/${id}${transcriptOnly ? '/transcript' : ''}`),
    onSuccess: (_r, v) => {
      if (!v.transcriptOnly) queryClient.removeQueries({ queryKey: ['meetings', v.id] })
      else queryClient.invalidateQueries({ queryKey: ['meetings', v.id, 'transcript'] })
      queryClient.invalidateQueries({ queryKey: ['meetings'], exact: true })
    },
  })
}
