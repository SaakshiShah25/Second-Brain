import { useQuery } from '@tanstack/react-query'
import type { CalendarEvent } from '../lib/calendar'
import { deviceTimeZone } from '../lib/push'
import { api } from './client'

export interface CalendarDays {
  ready: boolean // Google is set up on this server
  connected: boolean
  events: CalendarEvent[]
  trouble: string | null
}

// The person's Google events between two days. 'calendar' is not among what lib/offline.ts keeps, so they are never saved on the device.
export function useCalendar(from: string, to: string) {
  return useQuery({
    queryKey: ['calendar', from, to],
    queryFn: () => api.get<CalendarDays>(`/api/google/calendar?from=${from}&to=${to}&zone=${encodeURIComponent(deviceTimeZone())}`),
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
    placeholderData: (previous) => previous,
    meta: { handlesOwnErrors: true },
    retry: 1,
  })
}
