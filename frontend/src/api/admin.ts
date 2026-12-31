import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

// Mirrors api/routers/admin.py's /overview.
export interface UserStorage {
  notes: number; note_bytes: number; tasks: number; task_bytes: number
  documents: number; document_bytes: number; index_chunks: number; index_bytes: number
}

export interface AdminPerson {
  email: string
  active: boolean            // used the app in the chosen period
  joined: string | null
  last_seen: string | null   // last use inside the period
  last_sign_in: string | null
  notes: number              // notes sent in the period
  questions: number          // questions asked in the period
  problems: number           // times something stopped them in the period
  stored: { notes: number; tasks: number; kb: number } | null   // what is stored for them now, all time
}

export interface AdminIssue {
  severity: 'broke' | 'stopped' | 'refused' | 'setup'
  title: string
  impact: string             // what the person saw
  where: string | null       // the route / screen it happened on
  cause: string | null       // the error's type and message
  at: string | null          // where in the code it was raised (file:line in function)
  hint: string               // a plain next step
  count: number
  people: number
  who: { who: string; count: number }[]
  first: string | null
  last: string | null
  refs: string[]             // error reference codes, to find the crash in the logs
  occurrences: { at: string; who: string | null; ref: string | null; status: number | null }[]   // newest first
}

export interface AdminOverview {
  days: number
  since: string              // start of the period (calendar days in the admin's timezone)
  generated_at: string
  persisted: boolean
  // Is the server saving what it sees? Tells a page of zeros from a quiet day.
  data_health: { saving: boolean; last_error: string | null; last_saved_at: string | null; waiting: number; server_started_at: string; events_counted: number; latest_event_at: string | null }
  summary: {
    accounts: number; active: number; new_signups: number
    notes_sent: number; notes_saved: number; notes_failed: number; questions: number; stopped_people: number; problems: number
    todos_saved: number | null; list_items_saved: number | null
  }
  people: AdminPerson[]
  issues: AdminIssue[]       // what stopped someone from doing something
  handled: { title: string; count: number }[]   // limits the app dealt with itself (nobody was stopped)
  budget: { model: string; used: number; limit: number; left: number; blocked: boolean; minute_left: number | null }[]
  // The backup AIs: what they took over when the main model could not.
  fallback: {
    enabled: boolean; notes: number; calls: number; steps: { step: string; count: number }[]; failed: number; logged: number; groq_refused: number; tokens: number
    last_used: string | null; last_failed: string | null; last_failure: string | null; models: { model: string; notes: number }[]
  }
  capacity: { action: 'capture' | 'question'; samples: number; avg_tokens: Record<string, number>; left_today: number | null }[]
  features: { kind: string; feature: string; model: string; calls: number; tokens: number; avg_tokens: number; median_ms: number | null }[]
  storage: { available: boolean } & UserStorage
  accounts: number
  // Test accounts (…@myconfia.local, example.com…) are left out of every list here.
  hidden_accounts: number
  daily: { day: string; active: number; notes: number; todos: number; items: number; questions: number; problems: number }[]
  setup: { push: boolean }
  totals: { requests: number; failed_requests: number; p95_ms: number | null; active_users: number }
}

export function useIsAdmin() {
  return useQuery({
    queryKey: ['admin', 'me'],
    queryFn: () => api.get<{ admin: boolean }>('/api/admin/me'),
    staleTime: Infinity,
  })
}

// The browser's own timezone, in minutes east of UTC (India is 330), so "Today" means today where the admin is.
const tzMinutes = () => -new Date().getTimezoneOffset()

// Mirrors /monthly: one row per calendar month, kept for good (null = that table is not available yet).
export interface AdminMonth {
  month: string              // 2026-11
  partial: boolean           // the month still running
  accounts: number           // accounts that existed by the end of it
  new_signups: number
  active: number | null      // people who used the app on at least one day
  came_back: number | null   // of those, how many were also active the month before
  was_active_before: number | null
  notes: number | null; todos: number | null; list_items: number | null; questions: number | null
}

export function useAdminMonthly() {
  return useQuery({
    queryKey: ['admin', 'monthly'],
    queryFn: () => api.get<{ months: AdminMonth[] }>(`/api/admin/monthly?tz=${tzMinutes()}`),
    refetchInterval: 5 * 60_000,
  })
}

export function useAdminOverview(days: number) {
  return useQuery({
    queryKey: ['admin', 'overview', days],
    queryFn: () => api.get<AdminOverview>(`/api/admin/overview?days=${days}&tz=${tzMinutes()}`),
    refetchInterval: 60_000,
  })
}

// Mirrors api/routers/admin.py's /feedback.
export interface AdminFeedback {
  available: boolean
  days: number
  // Who has been asked: people are asked after their Nth saved note (api/routers/feedback.py).
  asking?: { after_notes: number; accounts: number; reached: number; not_now: number }
  ratings?: { count: number; average: number | null; counts: Record<'1' | '2' | '3' | '4', number>; weekly: { week: string; count: number; average: number }[] }
  by_rating?: Record<'1' | '2' | '3' | '4', { user: string; at: string; message: string | null }[]>
  reasons?: { tag: string; count: number }[]
  open_issues?: number
  items?: {
    id: number
    at: string
    kind: 'rating' | 'issue'
    rating: number | null
    tags: string[]
    message: string | null
    screen: string | null
    status: 'new' | 'seen' | 'fixed'
    user: string
    context: { app_version?: string; error_id?: string; about?: string; included?: string }
  }[]
}

export function useAdminFeedback(days = 3650) {
  return useQuery({
    queryKey: ['admin', 'feedback', days],
    queryFn: () => api.get<AdminFeedback>(`/api/admin/feedback?days=${days}`),
    refetchInterval: 60_000,
  })
}

export function useSetFeedbackStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: 'new' | 'seen' | 'fixed' }) => api.patch(`/api/admin/feedback/${id}`, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'feedback'] }),
  })
}

// Mirrors /launch: who took a free seat, who is waiting, and anyone not accounted for. Test accounts are never in it.
export interface LaunchPerson {
  email: string
  joined: string | null
  last_sign_in: string | null
  last_used: string | null
  days_used: number
  notes: number
  todos: number
  questions: number
  problems: number
  activated: boolean         // has saved at least one note
  seat?: number
  claimed_at?: string
  state?: string
}
export interface LaunchFunnel {
  totals: { landing: number; try: number; cta: number; login: number; signup_start: number; accounts: number }
  days: { day: string; landing: number; cta: number; login: number; signup_start: number; accounts: number }[]
  sources: { src: string; landing: number; cta: number; signup_start: number }[]
  since: string | null
}

export interface AdminLaunch {
  funnel: LaunchFunnel
  setup: { ready: boolean; problem: string | null; enforced: boolean; alert_email: boolean }
  seats: { cap: number; used: number; left: number; open: boolean }
  began: string | null
  today: { seats: number; waitlist: number }
  totals: { holders: number; activated: number; waitlist: number; existing: number; hidden_test_seats: number; hidden_accounts: number }
  holders: LaunchPerson[]
  others: LaunchPerson[]
  waitlist: { email: string; at: string; source: string; has_account: boolean; admitted_at: string | null }[]
  generated_at: string
}

export function useAdminLaunch() {
  return useQuery({
    queryKey: ['admin', 'launch'],
    queryFn: () => api.get<AdminLaunch>(`/api/admin/launch?tz=${tzMinutes()}`),
    refetchInterval: 30_000,
  })
}

export function useAdmitWaitlist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { email: string; admitted: boolean }) => api.post<{ ok: boolean }>('/api/admin/launch/admit', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'launch'] }),
  })
}

// Free access given by email (Admin → Plans).
export type GivenPlan = 'pro' | 'max' | 'tester'
export interface Grant { id: number; plan?: GivenPlan; email: string; until: string | null; note: string | null; created_at: string }

export const useGrants = () => useQuery({ queryKey: ['admin', 'grants'], queryFn: () => api.get<{ ready: boolean; plans_on: boolean; can_pay: boolean; can_choose: boolean; asked: { email: string; plan: GivenPlan; created_at: string }[]; grants: Grant[] }>('/api/admin/grants') })

export function useGiveAccess() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { email: string; until: string | null; note: string; plan: GivenPlan }) => api.post('/api/admin/grants', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'grants'] }),
  })
}

export function useTakeBackAccess() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: number) => api.delete(`/api/admin/grants/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'grants'] }) })
}
