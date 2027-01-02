import { useState } from 'react'
import { useGiveAccess, useGrants, useTakeBackAccess, type GivenPlan } from '../api/admin'
import { fullDate } from '../lib/dates'
import Button from './Button'
import { toast } from './Toast'

const field = 'h-11 w-full min-w-0 rounded-xl border border-border-strong bg-bg px-3 text-[0.9375rem]'

const PLAN: Record<GivenPlan, string> = { tester: 'Everything, no limits', pro: 'Pro', max: 'Max' }

// Admin → Plans: who asked for a plan, and giving one (or free, unlimited use) by email.
export default function AdminPlans() {
  const { data } = useGrants()
  const give = useGiveAccess()
  const takeBack = useTakeBackAccess()
  const [email, setEmail] = useState('')
  const [until, setUntil] = useState('')
  const [note, setNote] = useState('')
  const [plan, setPlan] = useState<GivenPlan>('tester')
  if (!data) return <p className="text-sm text-text-muted">Loading…</p>
  if (!data.ready) return <p className="text-sm text-text-muted">Run scripts/migration_58_billing.sql in the Supabase SQL editor to turn this on.</p>
  const today = new Date().toLocaleDateString('en-CA')
  return (
    <>
      <p className="mb-4 rounded-xl bg-bg-elevated px-3.5 py-2.5 text-[0.8125rem] leading-snug text-text-muted">
        {!data.plans_on ? 'Plans are off, so everyone has the early-access allowances (PLANS_ON).' : data.can_pay ? 'Plans are on, and people can pay.' : 'Plans are on, but nobody can pay yet: the Razorpay settings are missing.'}
      </p>
      {data.asked.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-1 px-1 font-semibold">Asked for a plan</h2>
          <ul className="divide-y divide-border">
            {data.asked.map((a) => {
              const has = data.grants.some((g) => g.email === a.email && (!g.until || g.until >= today))
              return (
                <li key={a.email} className="flex min-h-14 items-center gap-3 px-1">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem]">{a.email}</span>
                    <span className="block text-[0.8125rem] text-text-muted">{PLAN[a.plan]} · {fullDate(a.created_at.slice(0, 10))}</span>
                  </span>
                  {has ? <span className="text-[0.875rem] text-text-muted">Given</span> : <Button size="sm" disabled={give.isPending} onClick={() => give.mutate({ email: a.email, until: null, note: 'Asked in the app', plan: a.plan }, { onSuccess: () => toast(`${a.email} has ${PLAN[a.plan]}`) })}>Give {PLAN[a.plan]}</Button>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <form
        className="mb-4 flex flex-col gap-2.5 rounded-2xl border border-border bg-bg-card p-4"
        onSubmit={(e) => {
          e.preventDefault()
          give.mutate({ email, until: until || null, note, plan }, { onSuccess: () => { toast(`${email} has ${plan === 'tester' ? 'free access' : PLAN[plan]}`); setEmail(''); setUntil(''); setNote('') } })
        }}
      >
        <h2 className="font-semibold">Give a plan for free</h2>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" className={field} />
        {data.can_choose && (
          <select value={plan} onChange={(e) => setPlan(e.target.value as GivenPlan)} aria-label="Plan" className={field}>
            {Object.entries(PLAN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        )}
        <label className="flex items-center gap-3 text-[0.875rem] text-text-muted">
          <span className="flex-shrink-0">Last day (optional)</span>
          <input type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} className={field} />
        </label>
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" className={field} />
        <Button type="submit" variant="primary" disabled={give.isPending}>{give.isPending ? 'Saving…' : 'Give access'}</Button>
      </form>
      {data.grants.length === 0 && <p className="px-1 text-sm text-text-muted">Nobody has free access yet. Admins always do.</p>}
      <ul className="flex flex-col gap-2">
        {data.grants.map((g) => (
          <li key={g.id} className="flex items-center gap-3 rounded-2xl border border-border bg-bg-card px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.9375rem] font-medium">{g.email}</span>
              <span className="block text-[0.8125rem] text-text-muted">{PLAN[g.plan ?? 'tester']} · {g.until ? (g.until < today ? `Ended ${fullDate(g.until)}` : `Until ${fullDate(g.until)}`) : 'No end date'}{g.note ? ` · ${g.note}` : ''}</span>
            </span>
            <button type="button" disabled={takeBack.isPending} onClick={() => takeBack.mutate(g.id)} className="pressable flex-shrink-0 text-[0.875rem] font-medium text-danger">Remove</button>
          </li>
        ))}
      </ul>
    </>
  )
}
