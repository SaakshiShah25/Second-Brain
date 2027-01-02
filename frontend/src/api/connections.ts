import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

// What Claude or ChatGPT may see (api/routers/connections.py), and Google and email (api/routers/google.py).

export interface Choice {
  all_spaces: boolean
  spaces: number[]
  others: boolean // things that are in no space
  can_write: boolean
  documents: boolean
}

export interface ConnectionSpace {
  id: number
  name: string
  color: string | null
  sensitive: boolean
}

export interface Connection extends Choice {
  id: string
  name: string
  host: string
  paused: boolean
  created_at: string
  used_at: string | null
}

export interface ConnectionOptions {
  ready: boolean // false until migration 60 has been run: then a connection sees everything, as it always did
  spaces: ConnectionSpace[]
  can_write: boolean // the plan allows an app to change things
}

export interface LogLine {
  id: number
  connection_id: string
  said: string
  refused: boolean
  created_at: string
}

export interface GoogleStatus {
  ready: boolean
  calendar: boolean
  drive: boolean
  email: string | null
  email_ready: boolean
  email_address: string | null
}

const KEY = ['connections']
const GOOGLE = ['google']
export const LOG_PAGE = 50

export const useConnections = () => useQuery({ queryKey: KEY, queryFn: () => api.get<ConnectionOptions & { connections: Connection[] }>('/api/connections') })

export const useConnectionLog = (id: string) =>
  useInfiniteQuery({
    queryKey: [...KEY, 'log', id],
    queryFn: ({ pageParam }) => api.get<LogLine[]>(`/api/connections/log?connection_id=${encodeURIComponent(id)}${pageParam ? `&before=${pageParam}` : ''}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length < LOG_PAGE ? undefined : last[last.length - 1].id),
  })

export function useChangeConnection() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...fields }: Partial<Choice> & { id: string; paused?: boolean }) => api.patch(`/api/connections/${encodeURIComponent(id)}`, fields),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}

export function useDisconnect() {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: (id: string) => api.delete(`/api/connections/${encodeURIComponent(id)}`), onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }) })
}

// What a new connection starts with: every space that doesn't look private, and nothing else.
export const carefulChoice = (o: ConnectionOptions): Choice => ({
  all_spaces: false, spaces: o.spaces.filter((s) => !s.sensitive).map((s) => s.id), others: false, can_write: o.can_write, documents: false,
})

export function choiceLine(c: Choice, spaces: ConnectionSpace[]): string {
  const names = spaces.filter((s) => c.spaces.includes(s.id)).map((s) => s.name)
  const sees = c.all_spaces ? 'Sees everything' : names.length ? `Sees ${names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ')}` : c.others ? 'Sees only things in no space' : 'Sees nothing yet'
  return `${sees} · ${c.can_write ? 'can add and change' : 'can only read'}`
}

export const useGoogle = () => useQuery({ queryKey: GOOGLE, queryFn: () => api.get<GoogleStatus>('/api/google') })
export const useStartGoogle = () => useMutation({ mutationFn: (feature: 'calendar' | 'drive') => api.post<{ url: string }>(`/api/google/${feature}/start`), onSuccess: ({ url }) => window.location.assign(url) })
export const finishGoogle = (body: { code: string; state: string; picked: string }) => api.post<{ feature: 'calendar' | 'drive' | 'gmail' | 'drive_search'; added: number }>('/api/google/finish', body)

export function useGoogleOff() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (feature: 'calendar' | 'drive') => api.delete(`/api/google/${feature}`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: GOOGLE })
      void queryClient.invalidateQueries({ queryKey: ['tasks', 'now'] })
    },
  })
}

export function useEmailAddress() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (what: 'get' | 'new' | 'off') => (what === 'off' ? api.delete('/api/google/email-address/off') : api.post(`/api/google/email-address?new=${what === 'new'}`)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: GOOGLE }),
  })
}
