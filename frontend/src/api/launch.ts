import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from './client'

// The free seats (api/routers/launch.py). Public: no sign-in needed.
export interface Seats {
  configured: boolean   // false = no cap is being applied, so the page shows no counter
  cap: number
  used: number
  left: number
  open: boolean
}

export function useSeats() {
  return useQuery({
    queryKey: ['seats'],
    queryFn: () => api.get<Seats>('/api/launch/seats'),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })
}

export function useJoinWaitlist() {
  return useMutation({
    mutationFn: (v: { email: string; website: string }) => api.post<{ ok: boolean }>('/api/launch/waitlist', v),
  })
}

// "Try it" on the landing page (api/routers/launch.py): how one sentence would be filed. Nothing is saved.
export interface TryItem {
  text: string
  kind: 'todo' | 'note'
  date: string | null   // YYYY-MM-DD
  time: string | null   // HH:MM
  space: string
}

export function useTryIt() {
  return useMutation({
    mutationFn: (v: { text: string; today: string }) => api.post<{ items: TryItem[] }>('/api/launch/try', v),
  })
}
