import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { PlanInfo } from '../api/billing'
import { SUPPORT_EMAIL } from '../lib/errorDialog'

// Pages anyone can open without signing in, which a payment provider asks a website to have: prices, refunds, contact.
// The wording is a draft: have a lawyer read it before plans go on sale. The prices come from the server (plans.py), so
// they can't differ from what is charged.

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-12 text-text">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{title}</h1>
      <div className="flex flex-col gap-4 text-[0.9375rem] leading-relaxed text-text-muted">{children}</div>
      <nav className="mt-10 flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-5 text-sm text-text-muted">
        <Link to="/welcome" className="font-medium text-text">MyConfía</Link>
        <Link to="/pricing">Pricing</Link>
        <Link to="/refunds">Refunds and cancelling</Link>
        <Link to="/privacy">Terms and privacy</Link>
        <Link to="/contact">Contact</Link>
      </nav>
    </div>
  )
}

const H = ({ children }: { children: ReactNode }) => <h2 className="mt-2 text-[1.0625rem] font-semibold text-text">{children}</h2>
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
const size = (mb: number) => (mb >= 1024 ? `${Math.round(mb / 1024)} GB` : `${mb} MB`)

export function PricingPage() {
  const { data } = useQuery({ queryKey: ['public-plans'], queryFn: () => api.get<{ on: boolean; plans: PlanInfo[] }>('/api/billing/plans'), staleTime: 300_000 })
  const free = data?.plans[0]
  return (
    <Page title="Pricing">
      <p>Saving by hand, lists, reminders, search and downloading your data are free and unlimited on every plan. Plans differ in how much AI, storage and meeting time you get.</p>
      {data && !data.on && <p className="rounded-2xl bg-bg-elevated p-4 text-text">MyConfía is in early access. It is free for now, with a daily allowance of AI. These are the plans we intend to offer. They aren’t on sale yet.</p>}
      {free && data && (
        <div className="grid gap-3 sm:grid-cols-3">
          {data.plans.map((p) => (
            <section key={p.name} className="rounded-2xl border border-border bg-bg-card p-4">
              <h2 className="font-semibold text-text">{p.title}</h2>
              <p className="mt-1 text-xl font-semibold text-text">{rupees(p.monthly)}{p.monthly > 0 && <span className="text-sm font-normal text-text-muted"> a month</span>}</p>
              {p.yearly > 0 && <p className="text-sm">or {rupees(p.yearly)} a year</p>}
              <ul className="mt-3 flex flex-col gap-1 text-sm">
                <li>{p === free ? 'A monthly AI allowance' : `${Math.round(p.ai_units / free.ai_units)}× the AI of Free`}</li>
                <li>{size(p.storage_mb)} for documents</li>
                <li>{p.meeting_minutes / 60} {p.meeting_minutes === 60 ? 'hour' : 'hours'} of meetings a month</li>
                <li>Claude and ChatGPT: {p.connection_writes ? 'read and change' : 'read only'}</li>
              </ul>
            </section>
          ))}
        </div>
      )}
      {data?.on && <p>Pay by UPI or card through Razorpay. A plan renews by itself until you cancel. We never see your card or UPI details.</p>}
    </Page>
  )
}

export function RefundsPage() {
  return (
    <Page title="Refunds and cancelling">
      <H>Cancelling</H>
      <p>Cancel any time in You → Plan → Cancel plan. Nothing more is charged, and you keep the plan until the end of the time you have paid for. You can also cancel the Autopay in your UPI app.</p>
      <H>After the plan ends</H>
      <p>Your account goes back to Free. Nothing you saved is deleted, and all of it stays readable.</p>
      <H>If a renewal fails</H>
      <p>Your bank tries again over the next three days and your plan stays on meanwhile. If it still fails, the account goes back to Free.</p>
      <H>Refunds</H>
      <p>If you were charged by mistake, charged twice, or paid and didn’t get your plan, write to us and we refund it in full. For any other reason, write within 7 days of a payment and we will look at it. Approved refunds go back to the way you paid, usually within 5 to 7 working days.</p>
      <H>Changing plan</H>
      <p>Moving up starts at once: what is left of your old plan is turned into free days of the new one. Moving down starts when your paid time ends.</p>
    </Page>
  )
}

export function ContactPage() {
  return (
    <Page title="Contact">
      {SUPPORT_EMAIL ? (
        <p>Write to <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-text underline">{SUPPORT_EMAIL}</a>. For a payment, add the date and the payment id from Razorpay’s receipt. Please don’t send card or UPI details.</p>
      ) : (
        <p>Signed in, go to Settings → Help → “Report a problem”. We read every one. Please don’t include card or UPI details.</p>
      )}
    </Page>
  )
}
