import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

// Plans and paying (api/routers/billing.py). The browser never decides that a plan is on: it asks the server, which waits for
// Razorpay's signed message.

export type PlanName = 'free' | 'pro' | 'max' | 'tester'
export type Period = 'month' | 'year'

export interface PlanInfo {
  name: PlanName
  title: string
  monthly: number
  yearly: number
  ai_units: number
  storage_mb: number
  meeting_minutes: number
  connection_writes: boolean
}

export interface MyPlan {
  on: boolean
  can_pay: boolean
  plan: PlanName
  title: string
  ai: { used: number; limit: number; resets: string } // limit 0 = none
  storage: { used: number; limit: number }
  payment: {
    state: 'renews' | 'ends' | 'retrying' | 'failed'
    plan: PlanName
    period: Period
    until?: string
    next?: { plan: PlanName; period: Period; from: string } | null
  } | null
  plans: PlanInfo[]
  today: { what: string; used: number; limit: number }[] // the early-access allowance; empty once plans are on
  can_ask: boolean
  wants: PlanName | null // the plan they asked for while it can't be paid for
}

export interface PaySheet {
  key: string
  subscription_id: string
  plan: PlanName
  period: Period
  amount: number
  first_payment: string | null
}

export const PLAN_KEY = ['billing']
export const getPlan = () => api.get<MyPlan>('/api/billing')
export const usePlan = () => useQuery({ queryKey: PLAN_KEY, queryFn: getPlan, staleTime: 60_000 })
export const usedPercent = (p: MyPlan) => (p.ai.limit ? Math.min(100, Math.round((p.ai.used / p.ai.limit) * 100)) : 0)
export const planLine = (p: MyPlan) => (!p.on ? 'Free during early access' : p.ai.limit ? `${p.title} · ${usedPercent(p)}% of this month’s AI used` : p.title)

export const useStartPaying = () => useMutation({ meta: { handlesOwnErrors: true }, mutationFn: (body: { plan: PlanName; period: Period }) => api.post<PaySheet>('/api/billing/start', body) })

export function useWantPlan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (plan: PlanName) => api.post<{ wants: PlanName }>('/api/billing/interest', { plan }),
    onSuccess: ({ wants }) => queryClient.setQueryData<MyPlan>(PLAN_KEY, (old) => (old ? { ...old, wants } : old)),
  })
}

export function useCancelPlan() {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: () => api.post('/api/billing/cancel'), onSuccess: () => queryClient.invalidateQueries({ queryKey: PLAN_KEY }) })
}
