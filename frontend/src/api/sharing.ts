import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, fetchBlob } from './client'

// Shared spaces (api/routers/sharing.py). /api/sharing is the owner's side, /api/shared what an invited person gets.

export type Role = 'edit' | 'view'

export interface Member {
  id: string
  name: string
  email: string
  role: Role
}

export interface ShareSettings {
  members: Member[]
  invites: { id: number; role: Role }[]
  // Some papers in it are locked or in the owner's Drive: those are never shared.
  keeps_documents: boolean
}

export interface Invitation {
  space_id: number
  space: string
  color: string | null
  owner: string
  role: Role
  yours: boolean
  inside: boolean
}

export interface RoomTodo {
  id: number
  text: string
  detail: string | null
  done: boolean
  due_date: string | null
  due_time: string | null
  repeat: string | null
  priority: 'high' | 'normal' | 'low'
  list_id: number | null
  url: string | null
  by: string
  by_you: boolean
  assignee: string
  assignee_name: string
  for_you: boolean
}

export interface GivenTodo extends RoomTodo {
  space_id: number
  space: string
  can_tick: boolean
}

export interface RoomNote {
  id: number
  date: string | null
  text: string
  points: string[]
  by: string
  by_you: boolean
}

export interface Room {
  id: number
  name: string
  color: string | null
  role: Role
  owner: string
  you: string
  people: { id: string; name: string }[]
  notes: RoomNote[]
  todos: RoomTodo[]
  lists: { id: number; name: string; emoji: string | null }[]
  documents: { id: number; title: string; owner: string | null; category: string; expiry_date: string | null; mime_type: string }[]
}

export interface SharedSpace {
  id: number
  name: string
  color: string | null
  role: Role
  owner: string
}

const MINE = ['sharing']
const SHARED = ['shared']
const roomKey = (id: number) => [...SHARED, id]

// ---- the owner

export const useSharing = () => useQuery({ queryKey: MINE, queryFn: () => api.get<{ ready: boolean; spaces: Record<string, Member[]> }>('/api/sharing'), staleTime: 60_000 })
export const useShareSettings = (spaceId: number) => useQuery({ queryKey: [...MINE, spaceId], queryFn: () => api.get<ShareSettings>(`/api/sharing/${spaceId}`) })

function useChange<T>(run: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      for (const key of [MINE, ['tasks']]) void queryClient.invalidateQueries({ queryKey: key })
    },
  })
}

export function useInvite(spaceId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (role: Role) => api.post<{ link: string }>(`/api/sharing/${spaceId}/invites`, { role }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...MINE, spaceId] }),
  })
}
export const useCancelInvite = (spaceId: number) => useChange((id: number) => api.delete(`/api/sharing/${spaceId}/invites/${id}`))
export const useSetRole = (spaceId: number) => useChange(({ id, role }: { id: string; role: Role }) => api.patch(`/api/sharing/${spaceId}/people/${encodeURIComponent(id)}`, { role }))
export const useRemoveMember = (spaceId: number) => useChange((id: string) => api.delete(`/api/sharing/${spaceId}/people/${encodeURIComponent(id)}`))
export const useStopSharing = (spaceId: number) => useChange<void>(() => api.delete(`/api/sharing/${spaceId}`))
export const useAssign = () => useChange(({ spaceId, taskId, who }: { spaceId: number; taskId: number; who: string | null }) => api.put(`/api/sharing/${spaceId}/todos/${taskId}`, { who }))

// ---- someone invited

export const lookAtInvite = (token: string) => api.post<Invitation>('/api/shared/look', { token })

export function useJoin() {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: (token: string) => api.post<{ space_id: number }>('/api/shared/join', { token }), onSuccess: () => queryClient.invalidateQueries({ queryKey: SHARED }) })
}

export const useSharedWithMe = () => useQuery({ queryKey: SHARED, queryFn: () => api.get<{ spaces: SharedSpace[]; todos: GivenTodo[] }>('/api/shared'), staleTime: 30_000 })
// Other people change it too, so it is read again every half minute while it is open.
export const useRoom = (id: number) => useQuery({ queryKey: roomKey(id), queryFn: () => api.get<Room>(`/api/shared/${id}`), refetchInterval: 30_000, retry: false })

export type TodoFields = Partial<{ text: string; done: boolean; due_date: string | null; due_time: string | null; assignee: string | null; list_id: number | null }>

export function useRoomChanges(id: number) {
  const queryClient = useQueryClient()
  const options = { onSettled: () => queryClient.invalidateQueries({ queryKey: SHARED }) }
  const base = `/api/shared/${id}`
  return {
    addNote: useMutation({ mutationFn: (text: string) => api.post(`${base}/notes`, { text }), ...options }),
    changeNote: useMutation({ mutationFn: ({ noteId, text }: { noteId: number; text: string }) => api.patch(`${base}/notes/${noteId}`, { text }), ...options }),
    deleteNote: useMutation({ mutationFn: (noteId: number) => api.delete(`${base}/notes/${noteId}`), ...options }),
    addTodo: useMutation({ mutationFn: (fields: TodoFields) => api.post(`${base}/todos`, fields), ...options }),
    deleteTodo: useMutation({ mutationFn: (todoId: number) => api.delete(`${base}/todos/${todoId}`), ...options }),
    changeTodo: useMutation({
      mutationFn: ({ todoId, ...fields }: TodoFields & { todoId: number }) => api.patch(`${base}/todos/${todoId}`, fields),
      // A tick shows at once; whatever the server says afterwards replaces it.
      onMutate: ({ todoId, done }) => {
        if (done !== undefined) queryClient.setQueryData<Room>(roomKey(id), (room) => room && { ...room, todos: room.todos.map((t) => (t.id === todoId && !t.repeat ? { ...t, done } : t)) })
      },
      ...options,
    }),
    leave: useMutation({ mutationFn: () => api.post(`${base}/leave`), ...options }),
    ask: useMutation({ mutationFn: (query: string) => api.post<{ answer: string }>(`${base}/ask`, { query }) }),
  }
}

export const roomFile = (spaceId: number, documentId: number) => fetchBlob(`/api/shared/${spaceId}/documents/${documentId}/file`)
