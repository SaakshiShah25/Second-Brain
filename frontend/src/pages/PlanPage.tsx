import { useState } from 'react'
import { useCancelPlan, usePlan, usedPercent, type MyPlan } from '../api/billing'
import ConfirmDialog from '../components/ConfirmDialog'
import PageHeader from '../components/PageHeader'
import PlanPicker from '../components/PlanPicker'
import { toast } from '../components/Toast'
import { ALLOWANCE } from '../lib/plan'
import { fullDate, shortDate } from '../lib/dates'

const mb = (bytes: number) => (bytes > 0 && bytes < 1024 ** 2 ? 'under 1 MB' : bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1).replace('.0', '')} GB` : `${Math.round(bytes / 1024 ** 2)} MB`)
const TITLE = { free: 'Free', pro: 'Pro', max: 'Max', tester: 'Free access' }

// What plan this is, how much of it is used, and changing or cancelling it.
export default function PlanPage() {
  const { data: mine, isError, refetch } = usePlan()
  const cancel = useCancelPlan()
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="max-w-xl">
      <PageHeader title="Plan" backTo="/you" />
      {isError && <p className="text-[0.9375rem] text-text-muted">Couldn’t load your plan. <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">Try again</button></p>}
      {!mine && !isError && <p className="text-[0.9375rem] text-text-muted">Loading…</p>}
      {mine && (
        <>
          <section className="mb-6 rounded-2xl border border-border bg-bg-card p-4">
            <p className="text-[1.125rem] font-semibold tracking-tight">{mine.on ? mine.title : 'Free during early access'}</p>
            <PaymentLine payment={mine.payment} />
            {mine.today.map((t) => (
              <div key={t.what}>
                <p className="mt-3 text-[0.875rem] text-text-muted">{t.used} of {t.limit} {ALLOWANCE[t.what] ?? 'AI actions'} today</p>
                <Bar percent={Math.min(100, Math.round((t.used / t.limit) * 100))} label={ALLOWANCE[t.what] ?? 'AI actions'} />
              </div>
            ))}
            {mine.today.length > 0 && <p className="mt-2 text-[0.875rem] text-text-muted">Starts over tomorrow morning.</p>}
            {mine.today.length > 0 ? null : mine.ai.limit > 0 ? (
              <>
                <Bar percent={usedPercent(mine)} />
                <p className="mt-1.5 text-[0.875rem] text-text-muted">{usedPercent(mine)}% of this month’s AI used. Starts over {shortDate(mine.ai.resets)}.</p>
              </>
            ) : (
              <p className="mt-2 text-[0.875rem] text-text-muted">No AI limit.</p>
            )}
            <p className="mt-1 text-[0.875rem] text-text-muted">Documents: {mb(mine.storage.used)} of {mb(mine.storage.limit)}.</p>
            <p className="mt-3 border-t border-border pt-3 text-[0.8125rem] leading-relaxed text-text-faint">Notes, lists, reminders, search, answers that need no AI, and downloading your data are free and unlimited, always.</p>
          </section>
          {mine.plan !== 'tester' && (mine.on || mine.can_ask) && (
            <section className="mb-6">
              <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">{mine.plan === 'free' ? 'Need more?' : 'Change plan'}</h2>
              <PlanPicker mine={mine} onPaid={() => toast('You’re all set')} />
            </section>
          )}
          {mine.payment && (mine.payment.state === 'renews' || mine.payment.state === 'retrying' || mine.payment.next) && (
            <button type="button" onClick={() => setConfirming(true)} className="pressable w-full py-3 text-[0.9375rem] font-medium text-danger">Cancel plan</button>
          )}
        </>
      )}
      {confirming && mine?.payment && (
        <ConfirmDialog
          title="Cancel your plan?"
          message={`Nothing more will be charged.${mine.payment.until ? ` You keep ${TITLE[mine.payment.plan]} until ${fullDate(mine.payment.until)}.` : ''} After that you’re on Free, and everything you saved stays.`}
          confirmLabel="Cancel plan"
          busy={cancel.isPending}
          busyLabel="Cancelling…"
          onCancel={() => setConfirming(false)}
          onConfirm={() => cancel.mutate(undefined, { onSuccess: () => toast('Cancelled. Nothing more will be charged.'), onSettled: () => setConfirming(false) })}
        />
      )}
    </div>
  )
}

function PaymentLine({ payment: p }: { payment: MyPlan['payment'] }) {
  if (!p) return null
  const text = {
    renews: `${p.period === 'year' ? 'Yearly' : 'Monthly'}. Renews ${shortDate(p.until)}.`,
    ends: p.next ? `Until ${shortDate(p.until)}, then ${TITLE[p.next.plan]}, ${p.next.period === 'year' ? 'yearly' : 'monthly'}.` : `Cancelled. Yours until ${shortDate(p.until)}.`,
    retrying: 'The last payment didn’t go through. Your bank tries again over the next three days, and your plan stays on.',
    failed: 'The last payment didn’t go through, so you’re on Free. Nothing was deleted. Pay again to turn your plan back on.',
  }[p.state]
  return <p className={`mt-0.5 text-[0.875rem] leading-relaxed ${p.state === 'failed' || p.state === 'retrying' ? 'text-danger' : 'text-text-muted'}`}>{text}</p>
}

function Bar({ percent, label = 'This month’s AI' }: { percent: number; label?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-2 overflow-hidden rounded-full bg-bg-hover">
      <div className={`h-full rounded-full ${percent >= 100 ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${percent}%` }} />
    </div>
  )
}
