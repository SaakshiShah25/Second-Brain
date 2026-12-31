import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Loader2 } from 'lucide-react'
import { getPlan, PLAN_KEY, useStartPaying, useWantPlan, type MyPlan, type Period, type PlanInfo } from '../api/billing'
import { shortDate } from '../lib/dates'
import { isPhoneApp } from '../lib/phoneApp'
import { openPaySheet } from '../lib/razorpay'
import Button from './Button'
import Segmented from './Segmented'
import { sayError } from '../lib/plainWords'

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
const size = (mb: number) => (mb >= 1024 ? `${Math.round(mb / 1024)} GB` : `${mb} MB`)
const RANK = { free: 0, pro: 1, max: 2, tester: 3 }
// Longer than the slowest usual message from the bank; after that it still comes on by itself, just not on this screen.
const WAIT_SECONDS = 90

// Monthly / Yearly and the paid plans, with Pay. `onPaid` runs only once the server says the plan is on.
export default function PlanPicker({ mine, onPaid }: { mine: MyPlan; onPaid?: () => void }) {
  const queryClient = useQueryClient()
  const start = useStartPaying()
  const want = useWantPlan()
  const [period, setPeriod] = useState<Period>('year')
  const [phase, setPhase] = useState<'idle' | 'opening' | 'confirming' | 'slow'>('idle')
  const [problem, setProblem] = useState('')
  const [from, setFrom] = useState<string | null>(null)
  const paid = mine.plans.filter((p) => p.monthly > 0)
  const [chosen, setChosen] = useState(() => (mine.plan === 'pro' ? 'max' : 'pro'))
  const plan = paid.find((p) => p.name === chosen) ?? paid[0]
  if (!plan) return null
  const saves = Math.round((1 - plan.yearly / (plan.monthly * 12)) * 100)
  const same = mine.plan === plan.name && mine.payment?.period === period && mine.payment.state === 'renews'

  async function pay() {
    setProblem('')
    setPhase('opening')
    try {
      const sheet = await start.mutateAsync({ plan: plan.name, period })
      if (!(await openPaySheet(sheet, `${plan.title}, ${period === 'year' ? 'yearly' : 'monthly'}`))) return setPhase('idle')
      setPhase('confirming')
      setFrom(sheet.first_payment)
      for (let waited = 0; waited < WAIT_SECONDS; waited += 2) {
        await new Promise((r) => setTimeout(r, 2000))
        const now = await getPlan().catch(() => null)
        const started = now && now.plan === plan.name && now.payment?.period === period
        const booked = now?.payment?.next?.plan === plan.name && now.payment.next.period === period
        if (started || booked) {
          queryClient.setQueryData(PLAN_KEY, now)
          setPhase('idle')
          onPaid?.()
          return
        }
      }
      setPhase('slow')
    } catch (e) {
      setPhase('idle')
      setProblem(sayError(e, 'The payment sheet didn’t open. Check your connection, or a blocker in this browser, and try again. Nothing was charged.'))
    }
  }

  if (isPhoneApp()) return null
  if (phase === 'confirming' || phase === 'slow') {
    return (
      <div role="status" className="rounded-2xl border border-border bg-bg-card p-5 text-center">
        {phase === 'confirming' && <Loader2 size={24} className="mx-auto mb-3 animate-spin text-accent" />}
        <p className="font-semibold">{phase === 'confirming' ? 'Confirming with your bank…' : 'Your bank is taking its time'}</p>
        <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">
          {phase === 'confirming' ? 'This usually takes a few seconds.' : 'You don’t need to wait or pay again. Your plan comes on by itself as soon as the payment is confirmed.'}
          {from && ` The first payment is on ${shortDate(from)}.`}
        </p>
      </div>
    )
  }
  return (
    <div>
      <Segmented<Period> value={period} onChange={setPeriod} options={[{ value: 'month', label: 'Monthly' }, { value: 'year', label: `Yearly −${saves}%` }]} className="mb-3" />
      <div role="radiogroup" aria-label="Plan" className="flex flex-col gap-2.5">
        {paid.map((p) => <PlanCard key={p.name} plan={p} free={mine.plans[0]} period={period} on={p.name === plan.name} current={p.name === mine.plan} onClick={() => setChosen(p.name)} />)}
      </div>
      {problem && <p role="alert" className="mt-3 text-[0.875rem] text-danger">{problem}</p>}
      {mine.can_pay ? (
        <Button variant="primary" size="lg" block className="mt-4" disabled={phase !== 'idle' || same} onClick={pay}>
          {phase === 'opening' ? 'Opening…' : same ? 'This is your plan' : `Pay ${rupees(period === 'year' ? plan.yearly : plan.monthly)} a ${period}`}
        </Button>
      ) : (
        <>
          {mine.can_ask && (
            <Button variant="primary" size="lg" block className="mt-4" disabled={want.isPending || mine.wants === plan.name || mine.plan === plan.name} onClick={() => want.mutate(plan.name)}>
              {mine.plan === plan.name ? 'This is your plan' : mine.wants === plan.name ? `You asked for ${plan.title}` : `Ask for ${plan.title}`}
            </Button>
          )}
          <p className="mt-2.5 text-center text-[0.8125rem] leading-relaxed text-text-muted">
            {mine.wants ? 'We have your request. When your plan is switched on, it shows here.' : 'Payments aren’t open yet, so nothing is charged. We’ll see your request and may switch the plan on for you.'}
          </p>
        </>
      )}
      {mine.can_pay && <p className="mt-2.5 text-center text-[0.8125rem] leading-relaxed text-text-faint">
        UPI or card, by Razorpay. Renews every {period} until you cancel, which takes two taps.
        {mine.payment && RANK[plan.name] < RANK[mine.plan] && ' Your current plan stays until its paid time ends.'}
        {mine.payment && RANK[plan.name] > RANK[mine.plan] && ' What is left of your current plan is turned into free days first.'}
      </p>}
    </div>
  )
}

function PlanCard({ plan, free, period, on, current, onClick }: { plan: PlanInfo; free: PlanInfo; period: Period; on: boolean; current: boolean; onClick: () => void }) {
  const lines = [
    `${Math.round(plan.ai_units / free.ai_units)}× the AI of Free`,
    `${size(plan.storage_mb)} for documents`,
    `${Math.round(plan.meeting_minutes / 60)} hours of meetings a month`,
    ...(plan.connection_writes ? ['Claude and ChatGPT can add and change things'] : []),
  ]
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={`pressable rounded-2xl border p-4 text-left ${on ? 'border-accent bg-accent-soft' : 'border-border-strong bg-bg-card'}`}>
      <span className="flex items-baseline gap-2">
        <span className="text-[1.0625rem] font-semibold">{plan.title}</span>
        {current && <span className="text-[0.75rem] font-medium text-accent">Your plan</span>}
        <span className="ml-auto text-[1.0625rem] font-semibold tabular-nums">
          {rupees(period === 'year' ? plan.yearly : plan.monthly)}
          <span className="text-[0.8125rem] font-normal text-text-muted"> a {period}</span>
        </span>
      </span>
      {on && (
        <span className="mt-2 flex flex-col gap-1">
          {lines.map((l) => (
            <span key={l} className="flex items-start gap-1.5 text-[0.875rem] text-text-muted">
              <Check size={15} strokeWidth={2.4} className="mt-0.5 flex-shrink-0 text-accent" /> {l}
            </span>
          ))}
        </span>
      )}
    </button>
  )
}
