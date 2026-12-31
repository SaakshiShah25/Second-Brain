import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'
import { todayIso } from '../lib/items'

// A space's cards (api/routers/boards.py) and the few cards on Home. Space 0 is Others.

export type CardKind =
  | 'todos' | 'list' | 'upcoming' | 'habit' | 'counter' | 'tracker' | 'countdown' | 'notes' | 'people' | 'birthdays' | 'question' | 'documents' | 'links'

export interface CardSettings {
  list_id?: number
  days?: 'daily' | 'weekdays'
  goal?: number
  unit?: string
  fields?: string[]
  date?: string
  question?: string
}

export interface CardLogRow {
  id: number
  logged_on: string
  value: number[]
}

export interface BoardCard {
  id: number // below 0 while the starting board has not been changed yet
  kind: CardKind
  title: string
  settings: CardSettings
  size: 'half' | 'full'
  position: number
  log?: { today?: number; last?: CardLogRow[]; done_today?: boolean; streak?: number; week?: { date: string; done: boolean }[] }
}

export type NewCard = Pick<BoardCard, 'kind' | 'title' | 'settings'> & { size?: 'half' | 'full' }

export interface Board {
  cards: BoardCard[]
  stored: boolean
  can_change: boolean
}

export interface NowCard {
  kind: 'todo' | 'note' | 'old_todo' | 'person_date' | 'todo_date' | 'document' | 'meeting' | 'event'
  id: number
  title: string
  why: string
  task_id?: number
  note_id?: number
  person_id?: number
  document_id?: number
  meeting_id?: number
  event?: { people: { id: number | null; name: string }[]; place: string | null }
  forgotten?: boolean
}

export function useBoard(spaceId: number) {
  return useQuery({ queryKey: ['boards', spaceId], queryFn: () => api.get<Board>(`/api/boards/${spaceId}?today=${todayIso()}`) })
}

function useBoardMutation<A, R>(fn: (arg: A) => Promise<R>, ownErrors = false) {
  const queryClient = useQueryClient()
  return useMutation({
    meta: ownErrors ? { handlesOwnErrors: true } : undefined,
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['boards'] }),
  })
}

export const useAddCard = (spaceId: number) => useBoardMutation((card: NewCard) => api.post<BoardCard>(`/api/boards/${spaceId}/cards`, card), true)
export const useDescribeCard = () => useBoardMutation((text: string) => api.post<NewCard>('/api/boards/describe', { text }), true)
export const useArrangeBoard = (spaceId: number) => useBoardMutation((_: void) => api.post<BoardCard[]>(`/api/boards/${spaceId}/arrange`))
export const useOrderCards = (spaceId: number) => useBoardMutation((ids: number[]) => api.put(`/api/boards/${spaceId}/order`, { ids }))
export const useEditCard = () =>
  useBoardMutation(({ id, ...fields }: { id: number; title?: string; size?: 'half' | 'full'; settings?: CardSettings }) => api.patch<BoardCard>(`/api/boards/cards/${id}`, fields))
export const useRemoveCard = () => useBoardMutation((id: number) => api.delete(`/api/boards/cards/${id}`))
export const useLogOnCard = () =>
  useBoardMutation(({ id, values }: { id: number; values: number[] }) => api.post<CardLogRow>(`/api/boards/cards/${id}/log`, { values, day: todayIso() }))
export const useRemoveLog = () => useBoardMutation((id: number) => api.delete(`/api/boards/logs/${id}`))

// The person's own clock: the server runs on another one.
function localNow(): string {
  const d = new Date()
  return `${todayIso()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function useNow() {
  return useQuery({ queryKey: ['tasks', 'now'], queryFn: () => api.get<{ cards: NowCard[] }>(`/api/now?at=${localNow()}`), refetchInterval: 5 * 60_000 })
}

// Things set aside a while ago, in a different order each day.
export function useRediscover() {
  return useQuery({ queryKey: ['tasks', 'rediscover'], queryFn: () => api.get<{ cards: NowCard[] }>(`/api/now/rediscover?at=${localNow()}`), staleTime: 10 * 60_000 })
}

export function usePutAway() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { kind: NowCard['kind']; id: number; action: 'later' | 'stop' }) => api.post('/api/now/put-away', body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['tasks', 'now'] }),
  })
}
