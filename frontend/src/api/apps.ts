import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

// Names hidden from AI (api/routers/names.py), My context (context.py), and looking through Gmail, Slack and Drive (other_apps.py).

export interface HiddenName {
  alias: string
  kind: 'person' | 'own'
  value: string
}
export interface HiddenNames {
  ready: boolean
  on: boolean
  names: HiddenName[]
}

const NAMES = ['hidden-names']
export const useHiddenNames = () => useQuery({ queryKey: NAMES, queryFn: () => api.get<HiddenNames>('/api/names') })

function useNames<T>(run: (v: T) => Promise<HiddenNames>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: (now) => queryClient.setQueryData(NAMES, now) })
}
export const useHideNames = () => useNames((on: boolean) => api.put('/api/names', { on }))
export const useAddHidden = () => useNames((value: string) => api.post('/api/names', { value }))
export const useRemoveHidden = () => useNames((alias: string) => api.delete(`/api/names/${encodeURIComponent(alias)}`))

export type ContextPart = 'name' | 'spaces' | 'people' | 'due'
export interface MyContext {
  ready: boolean
  about: string
  parts: Record<ContextPart, boolean>
  preview: string
}

const CONTEXT = ['my-context']
export const useMyContext = () => useQuery({ queryKey: CONTEXT, queryFn: () => api.get<MyContext>('/api/context') })
export function useSaveContext() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { about?: string; parts?: Partial<Record<ContextPart, boolean>> }) => api.put<MyContext>('/api/context', body),
    onSuccess: (now) => queryClient.setQueryData(CONTEXT, now),
  })
}

export type Source = 'gmail' | 'slack' | 'drive'
export interface Found {
  source: Source
  id: string
  title: string
  who: string
  date: string | null
  text: string
  url: string
}
export type AppsStatus = Record<Source, { ready: boolean; on: boolean; who: string | null }>

export const SOURCE_NAME: Record<Source, string> = { gmail: 'Gmail', slack: 'Slack', drive: 'Google Drive' }
export const SOURCES: Source[] = ['gmail', 'slack', 'drive']

const APPS = ['apps']
export const useApps = () => useQuery({ queryKey: APPS, queryFn: () => api.get<AppsStatus>('/api/apps') })

export const useSearchApp = (source: Source | undefined, q: string) =>
  useQuery({
    queryKey: [...APPS, source, q],
    queryFn: () => api.get<Found[]>(`/api/apps/${source}/search?q=${encodeURIComponent(q)}`),
    enabled: !!source,
    retry: false,
    staleTime: 60_000,
  })

export const wholeOf = (f: Found) => (f.source === 'slack' ? Promise.resolve({ text: f.text }) : api.get<{ text: string }>(`/api/apps/${f.source}/item?id=${encodeURIComponent(f.id)}`))

const path = (source: Source) => (source === 'slack' ? '/api/apps/slack' : `/api/google/${source === 'drive' ? 'drive_search' : 'gmail'}`)
export const useConnectApp = () => useMutation({ mutationFn: (source: Source) => api.post<{ url: string }>(`${path(source)}/start`), onSuccess: ({ url }) => window.location.assign(url) })
export function useDisconnectApp() {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: (source: Source) => api.delete(path(source)), onSettled: () => queryClient.invalidateQueries({ queryKey: APPS }) })
}
export const finishSlack = (body: { code: string; state: string }) => api.post('/api/apps/slack/finish', body)
