import { useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronDown, Database, Download, Gauge, LifeBuoy, MessageSquareHeart, RefreshCw } from 'lucide-react'
import { fetchBlob } from '../api/client'
import { showError } from '../lib/errorDialog'
import {
  useAdminFeedback,
  useAdminLaunch,
  useAdmitWaitlist,
  useAdminMonthly,
  useAdminOverview,
  useSetFeedbackStatus,
  type AdminIssue,
  type AdminLaunch,
  type AdminMonth,
  type AdminOverview,
  type AdminPerson,
} from '../api/admin'
import AdminPlans from '../components/AdminPlans'
import PageHeader from '../components/PageHeader'
import Segmented from '../components/Segmented'
import { sayError } from '../lib/plainWords'

// The owner's view (api/routers/admin.py). Five sections, each answering one question - and each says what time it covers:
//   Launch    - who took a free seat, how are they getting on, who is waiting, is anyone missing?  (live)
//   Overview  - is it being used, and is anything stopping people?      (Today / 7 days / 30 days)
//   People    - who is using it, who is not, and how much each has stored  (Today / 7 days / 30 days)
//   Feedback  - are they happy, and what are they telling us?          (all time)
//   Monthly   - is it growing, and are people coming back?             (every calendar month, kept for good)
//   System    - will the AI budget hold, is anything set up wrong?     (today so far; storage is all time)
// Admins only - the list is hardcoded in api/routers/admin.py.

type Section = 'launch' | 'overview' | 'people' | 'feedback' | 'monthly' | 'system' | 'plans'

// What each AI step does, in plain words (the names are the code's own).
const FEATURE_LABEL: Record<string, string> = {
  extraction: 'reading notes',
  meeting: 'writing up a meeting',
  decider: 'first look (safe? note or question?)',
  moderation: 'safety check',
  intent: 'note or question?',
  agent: 'answering questions',
  answer: 'answering questions',
  planner: 'planning a search',
  morning_brief: 'morning summary',
  parse_query: 'understanding questions',
  retrieval: 'answering questions',
}
const featureLabel = (f: string) => FEATURE_LABEL[f] ?? f

const shortModel = (m: string) => m.replace('openai/gpt-oss-', 'GPT-OSS ').replace('cohere', 'Cohere')
const num = (n: number) => n.toLocaleString()
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

function bytes(n: number) {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`
}

function when(iso: string | null) {
  if (!iso) return '-'
  const d = new Date(iso)
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`
  const days = Math.round(mins / (24 * 60))
  return days < 14 ? `${days} ${days === 1 ? 'day' : 'days'} ago` : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

const dayName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const stamp = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '-'
const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '-')

function Card({ icon: Icon, title, children, aside }: { icon?: typeof Gauge; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mb-4 rounded-2xl border border-border bg-bg-card p-4">
      <h2 className="mb-3 flex items-center gap-2 text-[0.9375rem] font-semibold">
        {Icon && <Icon size={17} strokeWidth={2} className="text-text-muted" />}
        {title}
        {aside && <span className="ml-auto text-[0.8125rem] font-normal text-text-muted">{aside}</span>}
      </h2>
      {children}
    </section>
  )
}

function Bar({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100))
  const tone = pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-[#d9731f]' : 'bg-success'
  return (
    <div className="h-2 overflow-hidden rounded-full bg-bg-elevated">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[0.9375rem] text-text-muted">{children}</p>
}

function Tile({ value, label, sub, tone = '' }: { value: ReactNode; label: string; sub?: ReactNode; tone?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-bg-card p-3.5">
      <p className="text-[0.8125rem] text-text-muted">{label}</p>
      <p className={`mt-0.5 text-[1.75rem] leading-tight font-semibold tabular-nums ${tone}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[0.75rem] leading-snug text-text-muted">{sub}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- Overview

// Is the data real? Only said when something is wrong, so a page of zeros can be told from a quiet day.
function DataWarning({ o }: { o: AdminOverview }) {
  if (o.persisted) return null
  const h = o.data_health
  return (
    <p role="status" className="mb-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-[0.8125rem] leading-snug text-danger">
      History is not being saved, so these numbers are only what this server has seen since it started ({when(h.server_started_at)}).
      {h.last_error ? ` Reason: ${h.last_error}` : ' The events table could not be read.'}
    </p>
  )
}

function Summary({ o }: { o: AdminOverview }) {
  const s = o.summary
  const dash = (n: number | null) => (n === null ? '-' : num(n))
  return (
    <>
      <div className="mb-2 grid grid-cols-2 gap-2.5">
        <Tile value={num(s.active)} label="People active" sub={`of ${plural(s.accounts, 'account')}`} />
        <Tile value={num(s.new_signups)} label="New sign-ups" sub="joined in this period" />
        <Tile
          value={num(s.notes_saved)}
          label="Notes saved"
          sub={s.notes_failed > 0 ? <span className="text-danger">{num(s.notes_failed)} didn&apos;t save</span> : undefined}
        />
        <Tile value={num(s.questions)} label="Questions asked" />
        <Tile value={dash(s.todos_saved)} label="To-dos added" />
        <Tile value={dash(s.list_items_saved)} label="List items added" />
      </div>
      <p className="mb-4 px-1 text-[0.75rem] leading-snug text-text-faint">
        Active = opened or used the app at least once in this period (looking at this admin page does not count). Notes, to-dos and list items are counted
        when they were saved, however they were added (typed, spoken, or from Claude). A note that didn&apos;t save is one the person sent that never reached their notes.
      </p>
    </>
  )
}

const SEVERITY: Record<AdminIssue['severity'], { label: string; tone: string }> = {
  broke: { label: 'Broke', tone: 'bg-danger/10 text-danger' },
  stopped: { label: 'Stopped them', tone: 'bg-[#d9731f]/10 text-[#d9731f]' },
  refused: { label: 'Said no', tone: 'bg-bg-elevated text-text-muted' },
  setup: { label: 'Not a person', tone: 'bg-bg-elevated text-text-muted' },
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="w-24 flex-shrink-0 text-text-faint">{label}</dt>
      <dd className="min-w-0 break-words text-text">{children}</dd>
    </div>
  )
}

// One thing that went wrong. Closed: what it was, how often, to whom. Open: where it happened, why, where in the code to look,
// what to try, and each time it happened - everything needed to fix it without digging.
function IssueRow({ i }: { i: AdminIssue }) {
  const [open, setOpen] = useState(false)
  const sev = SEVERITY[i.severity]
  const who = i.people === 0 ? 'no signed-in person' : i.people === 1 ? `1 person (${i.who[0]?.who})` : `${i.people} people`
  const spread = i.count > 1 && i.people === 1 ? ' — all to the same person' : ''
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="pressable w-full text-left">
        <span className="flex items-start gap-2">
          <span className="min-w-0 flex-1">
            <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold ${sev.tone}`}>{sev.label}</span>
            <span className="block text-[0.9375rem] leading-snug font-medium">{i.title}</span>
            <span className="mt-0.5 block text-[0.8125rem] leading-snug text-text-muted">
              {plural(i.count, 'time')}, {who}{spread} · last {when(i.last)}
            </span>
          </span>
          <ChevronDown size={17} strokeWidth={2} className={`mt-1 flex-shrink-0 text-text-faint ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="mt-2.5 rounded-xl bg-bg-elevated p-3 text-[0.8125rem] leading-snug">
          <dl className="flex flex-col gap-2">
            <Fact label="What they saw">{i.impact}</Fact>
            {i.where && <Fact label="Where">{i.where}</Fact>}
            {i.cause && <Fact label="Cause">{i.cause}</Fact>}
            {i.at && <Fact label="In the code">{i.at}</Fact>}
            {i.refs.length > 0 && <Fact label="Reference">{i.refs.join(', ')} — search for it in the Render logs</Fact>}
            <Fact label="First / last">{stamp(i.first)} / {stamp(i.last)}</Fact>
            {i.who.length > 0 && <Fact label="Who">{i.who.map((w) => `${w.who} (${w.count})`).join(', ')}</Fact>}
            <Fact label="What to try">{i.hint}</Fact>
          </dl>
          {i.occurrences.length > 1 && (
            <>
              <p className="mt-3 mb-1 text-text-faint">Each time{i.count > i.occurrences.length ? ` (latest ${i.occurrences.length} of ${i.count})` : ''}</p>
              <ul className="flex flex-col gap-1">
                {i.occurrences.map((o, n) => (
                  <li key={n} className="flex flex-wrap gap-x-2 text-text-muted">
                    <span className="tabular-nums">{stamp(o.at)}</span>
                    {o.who && <span>{o.who}</span>}
                    {o.ref && <span className="tabular-nums">ref {o.ref}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </li>
  )
}

// Everything that went wrong in the period, worst first, in the words the person would use - or a clear all-clear.
function WhatWentWrong({ o }: { o: AdminOverview }) {
  const { issues, summary } = o
  return (
    <Card
      icon={issues.length ? AlertTriangle : CheckCircle2}
      title="What went wrong"
      aside={summary.stopped_people > 0 ? `${plural(summary.stopped_people, 'person', 'people')} affected` : undefined}
    >
      {issues.length === 0 ? (
        <p className="text-[0.9375rem] text-success">Nothing went wrong in this period.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {issues.map((i, n) => <IssueRow key={`${i.title}${i.where}${i.cause}${n}`} i={i} />)}
        </ul>
      )}
      <details className="mt-3 text-[0.75rem] leading-snug text-text-faint">
        <summary className="cursor-pointer">What counts as a problem?</summary>
        <p className="mt-1.5">
          <b className="font-semibold">Broke</b>: an error on our side (the person saw an error message with a reference code) or a screen that crashed.{' '}
          <b className="font-semibold">Stopped them</b>: the AI was too busy, or they hit their daily or monthly allowance or the speed limit.{' '}
          <b className="font-semibold">Said no</b>: the app turned down something the person sent (for example an empty note).{' '}
          <b className="font-semibold">Not a person</b>: a scheduled job or website called an address that doesn&apos;t exist. Not counted: limits the app handled by
          itself (a backup model took over - see System), and the app asking whether reminders are set up.
        </p>
      </details>
    </Card>
  )
}

function DayByDay({ o }: { o: AdminOverview }) {
  if (o.daily.length < 2) return null
  return (
    <Card title="Day by day">
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full text-left text-[0.8125rem]">
          <thead className="text-text-faint">
            <tr>
              <th className="px-1 pb-1.5 font-medium">Day</th>
              <th className="px-1 pb-1.5 text-right font-medium">Active</th>
              <th className="px-1 pb-1.5 text-right font-medium">Notes</th>
              <th className="px-1 pb-1.5 text-right font-medium">To-dos</th>
              <th className="px-1 pb-1.5 text-right font-medium">Items</th>
              <th className="px-1 pb-1.5 text-right font-medium">Asked</th>
              <th className="px-1 pb-1.5 text-right font-medium">Problems</th>
            </tr>
          </thead>
          <tbody>
            {[...o.daily].reverse().map((d) => (
              <tr key={d.day} className="border-t border-border">
                <td className="px-1 py-1.5 whitespace-nowrap">{dayName(d.day)}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{d.active}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{d.notes}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{d.todos}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{d.items}</td>
                <td className="px-1 py-1.5 text-right tabular-nums">{d.questions}</td>
                <td className={`px-1 py-1.5 text-right tabular-nums ${d.problems ? 'text-danger' : 'text-text-faint'}`}>{d.problems}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[0.75rem] leading-snug text-text-faint">
        Active = people who used the app that day. Notes, To-dos and Items (list items) are what was saved that day; Asked = questions asked.
      </p>
    </Card>
  )
}

function Overview({ o }: { o: AdminOverview }) {
  return (
    <>
      <DataWarning o={o} />
      <Summary o={o} />
      <WhatWentWrong o={o} />
      <DayByDay o={o} />
      {o.persisted && (
        <p className="mb-4 px-1 text-[0.75rem] text-text-faint">Live data · last activity {when(o.data_health.latest_event_at)}</p>
      )}
    </>
  )
}

// ---------------------------------------------------------------- People

function PersonRow({ p }: { p: AdminPerson }) {
  const seen = p.active ? `Seen ${when(p.last_seen)}` : p.last_sign_in ? `Signed in ${when(p.last_sign_in)}` : 'Never signed in'
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <p className="truncate text-[0.9375rem] font-medium">{p.email}</p>
      <p className="mt-0.5 text-[0.8125rem] text-text-muted">
        {seen}
        {p.active && (
          <>
            {' '}
            · {plural(p.notes, 'note')} · {plural(p.questions, 'question')} in this period
            {p.problems > 0 && <span className="text-danger"> · {plural(p.problems, 'problem')}</span>}
          </>
        )}
      </p>
      <p className="mt-0.5 text-[0.75rem] text-text-faint">
        {p.stored ? `Stored now: ${plural(p.stored.notes, 'note')}, ${plural(p.stored.tasks, 'to-do')}, ${bytes(p.stored.kb * 1024)}` : 'Nothing stored'} · joined{' '}
        {shortDate(p.joined)}
      </p>
    </li>
  )
}

function ExcelDownload({ o }: { o: AdminOverview }) {
  const [busy, setBusy] = useState(false)
  async function download() {
    setBusy(true)
    try {
      const blob = await fetchBlob('/api/admin/users.xlsx')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `myconfia-users-${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mb-4 rounded-2xl border border-border bg-bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[0.9375rem] font-semibold">Everyone, in Excel</h2>
        <button
          type="button"
          onClick={download}
          disabled={busy}
          className="pressable flex h-10 items-center gap-2 rounded-xl border border-border-strong bg-bg-elevated px-3.5 text-[0.875rem] font-medium disabled:opacity-50"
        >
          <Download size={16} strokeWidth={2} /> {busy ? 'Preparing…' : 'Download'}
        </button>
      </div>
      <p className="mt-2 text-[0.8125rem] leading-snug text-text-muted">
        One row per person, over their whole time with the app (not just this period): when they joined and last used it, days used, notes and to-dos
        stored, questions, and storage.
      </p>
      {o.hidden_accounts > 0 && (
        <p className="mt-1.5 text-[0.75rem] text-text-faint">
          {plural(o.hidden_accounts, 'test account')} left out (…@myconfia.local, example.com), here and in the file.
        </p>
      )}
    </section>
  )
}

const ROW_LIMIT = 50

function People({ o }: { o: AdminOverview }) {
  const [which, setWhich] = useState<'active' | 'quiet'>('active')
  const active = o.people.filter((p) => p.active)
  const quiet = o.people.filter((p) => !p.active)
  const list = which === 'active' ? active : quiet
  return (
    <>
      <Segmented
        className="mb-3"
        value={which}
        onChange={setWhich}
        options={[
          { value: 'active', label: `Active · ${active.length}` },
          { value: 'quiet', label: `Not active · ${quiet.length}` },
        ]}
      />
      <Card title={which === 'active' ? 'Used the app in this period' : 'Did not use the app in this period'}>
        {list.length === 0 ? (
          <Empty>{which === 'active' ? 'Nobody used the app in this period.' : 'Everyone with an account used the app.'}</Empty>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {list.slice(0, ROW_LIMIT).map((p) => <PersonRow key={p.email} p={p} />)}
          </ul>
        )}
        {list.length > ROW_LIMIT && <p className="mt-3 text-[0.75rem] text-text-faint">Showing the first {ROW_LIMIT}. The Excel file has everyone.</p>}
      </Card>
      <p className="mb-4 px-1 text-[0.75rem] leading-snug text-text-faint">
        &quot;In this period&quot; counts only the days selected above. &quot;Stored now&quot; is everything they have saved so far, over their whole time with the app.
      </p>
      <ExcelDownload o={o} />
    </>
  )
}

// ---------------------------------------------------------------- Feedback

const FACE = { 4: '😍', 3: '🙂', 2: '😐', 1: '🙁' } as const
const FACE_LABEL = { 4: 'Loving it', 3: 'Good', 2: 'Okay', 1: 'Poor' } as const
const TAG_LABEL: Record<string, string> = {
  wrong_answers: 'Wrong answers', slow: 'Slow', confusing: 'Confusing', missing_feature: 'Missing something', other: 'Something else',
  quick_to_log: 'Quick to log', understood_me: 'Understood me', reminders_helped: 'Dates and reminders', helpful_answers: 'Helpful answers',
  kept_organised: 'Kept me organised', looks_good: 'Looks good', other_good: 'Something else (good)',
  wrong_answer: 'Wrong or odd answer', wrong_space: 'Filed in the wrong place', broke: 'Something broke', idea: 'Idea or request',
}

// What people say about the app (api/routers/feedback.py): who said it, the rating, why, and the problems they reported.
function Feedback() {
  const { data } = useAdminFeedback()
  const setStatus = useSetFeedbackStatus()
  if (!data) return <p className="text-sm text-text-muted">Loading…</p>
  if (!data.available)
    return (
      <Card icon={MessageSquareHeart} title="Feedback">
        <Empty>Run the database migration (schema.sql section 47) to start collecting ratings and reports.</Empty>
      </Card>
    )
  const r = data.ratings!
  const a = data.asking
  // A rating with nothing more to say is already named under Ratings; this list is for comments, reasons and reports.
  const items = (data.items ?? []).filter((i) => i.kind === 'issue' || i.message || i.tags.length > 0)
  const max = Math.max(1, ...Object.values(r.counts))
  return (
    <>
      <Card icon={MessageSquareHeart} title="When people are asked">
        <p className="text-[0.875rem] leading-snug text-text-muted">
          Right after something went well (a note saved, a to-do ticked off), once someone has done {a?.after_notes ?? 4} such things and come back after their first day. After
          &quot;Not now&quot;: 5 more and 3 days. After a rating: 25 more and 30 days. Anyone can also send feedback at any time from Settings.
        </p>
        {a && (
          <p className="mt-2.5 text-[0.9375rem]">
            <span className="font-semibold tabular-nums">{a.reached}</span> of {plural(a.accounts, 'person', 'people')} {a.reached === 1 ? 'has' : 'have'} saved {a.after_notes}+ notes so far
            <span className="text-text-muted">
              {' '}
              · {plural(r.count, 'rating')} · {a.not_now} tapped &quot;Not now&quot;
            </span>
          </p>
        )}
      </Card>

      <Card icon={MessageSquareHeart} title="Ratings" aside={data.open_issues ? `${plural(data.open_issues, 'new report')}` : 'all time'}>
        {r.count === 0 ? (
          <Empty>No ratings yet.</Empty>
        ) : (
          <>
            <p className="text-[0.9375rem]">
              <span className="text-2xl font-semibold tabular-nums">{r.average?.toFixed(1)}</span>
              <span className="text-text-muted"> out of 4 on average · {plural(r.count, 'rating')}</span>
            </p>
            <p className="mb-3 text-[0.75rem] text-text-faint">4 = Loving it, 3 = Good, 2 = Okay, 1 = Poor.</p>
            <div className="flex flex-col gap-3">
              {([4, 3, 2, 1] as const).map((n) => {
                const who = data.by_rating?.[String(n) as '1'] ?? []
                return (
                  <div key={n}>
                    <div className="flex items-center gap-2.5 text-[0.8125rem]">
                      <span className="w-6 text-center text-base" aria-hidden="true">{FACE[n]}</span>
                      <span className="w-16 text-text-muted">{FACE_LABEL[n]}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-bg-elevated">
                        <div className={`h-full rounded-full ${n <= 2 ? 'bg-danger' : 'bg-success'}`} style={{ width: `${(r.counts[String(n) as '1'] / max) * 100}%` }} />
                      </div>
                      <span className="w-6 text-right tabular-nums text-text-muted">{r.counts[String(n) as '1']}</span>
                    </div>
                    {who.length > 0 && (
                      <ul className="mt-1 ml-[2.125rem] flex flex-col gap-0.5 text-[0.8125rem] text-text-muted">
                        {who.map((w, k) => (
                          <li key={k} className="truncate">
                            {w.user} <span className="text-text-faint">· {shortDate(w.at)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
        {(data.reasons?.length ?? 0) > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {data.reasons!.map((t) => (
              <span key={t.tag} className="rounded-full bg-bg-elevated px-2.5 py-1 text-[0.75rem] text-text-muted">
                {TAG_LABEL[t.tag] ?? t.tag} · {t.count}
              </span>
            ))}
          </div>
        )}
      </Card>

      <Card title={`Comments and reports · ${items.length}`}>
        {items.length === 0 ? (
          <Empty>Nothing yet.</Empty>
        ) : (
          <div className="flex flex-col gap-2.5">
            {items.map((i) => (
              <div key={i.id} className="rounded-xl border border-border p-3 text-[0.875rem]">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{i.user}</span>
                  <span className="flex-shrink-0 text-[0.75rem] text-text-faint">{when(i.at)}</span>
                </div>
                <p className="mt-0.5 text-[0.8125rem] text-text-muted">
                  {i.kind === 'issue' ? 'Reported a problem' : `${FACE[(i.rating ?? 1) as 1]} ${FACE_LABEL[(i.rating ?? 1) as 1]}`}
                  {i.tags.length > 0 && ` · ${i.tags.map((t) => TAG_LABEL[t] ?? t).join(', ')}`}
                </p>
                {i.message && <p className="mt-1.5 whitespace-pre-wrap leading-snug">{i.message}</p>}
                {i.context.included && (
                  <p className="mt-1.5 rounded-lg bg-bg-elevated px-2.5 py-1.5 text-[0.8125rem] leading-snug text-text-muted">
                    Reply they included: {i.context.included}
                  </p>
                )}
                <p className="mt-1.5 text-[0.75rem] text-text-faint">
                  {[i.screen, i.context.about && `about ${i.context.about}`, i.context.app_version, i.context.error_id && `ref ${i.context.error_id}`].filter(Boolean).join(' · ')}
                </p>
                {i.kind === 'issue' && (
                  <div className="mt-2 flex gap-1.5">
                    {(['new', 'seen', 'fixed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatus.mutate({ id: i.id, status: st })}
                        aria-pressed={i.status === st}
                        className={`pressable h-8 rounded-full border px-3 text-[0.8125rem] capitalize ${i.status === st ? 'border-accent bg-accent-soft text-accent' : 'border-border-strong text-text-muted'}`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  )
}

// ---------------------------------------------------------------- Monthly

const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
const dashN = (n: number | null) => (n === null ? '-' : num(n))

// Month by month, for good - the growth view. Built from the data itself, so it reaches back further than the 30 days of detailed
// events the other sections use.
function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[1.125rem] leading-tight font-semibold tabular-nums">{value}</p>
      <p className="text-[0.6875rem] leading-snug text-text-muted">{label}</p>
    </div>
  )
}

// One card per month: a phone has no room for nine columns.
function MonthCard({ m }: { m: AdminMonth }) {
  const back = m.came_back === null || !m.was_active_before ? '-' : `${num(m.came_back)} of ${num(m.was_active_before)}`
  return (
    <section className="mb-3 rounded-2xl border border-border bg-bg-card p-4">
      <h2 className="mb-3 flex items-baseline gap-2 text-[0.9375rem] font-semibold">
        {monthName(m.month)}
        {m.partial && <span className="text-[0.75rem] font-normal text-text-faint">so far</span>}
      </h2>
      <div className="grid grid-cols-4 gap-x-2 gap-y-3">
        <Stat value={dashN(m.active)} label="Active" />
        <Stat value={back} label="Came back" />
        <Stat value={num(m.new_signups)} label="Joined" />
        <Stat value={num(m.accounts)} label="Accounts" />
        <Stat value={dashN(m.notes)} label="Notes" />
        <Stat value={dashN(m.todos)} label="To-dos" />
        <Stat value={dashN(m.list_items)} label="List items" />
        <Stat value={dashN(m.questions)} label="Questions" />
      </div>
    </section>
  )
}

function Monthly() {
  const { data, isLoading } = useAdminMonthly()
  if (isLoading || !data) return <p className="text-sm text-text-muted">Loading…</p>
  return (
    <>
      {data.months.map((m) => <MonthCard key={m.month} m={m} />)}
      <p className="mb-4 px-1 text-[0.75rem] leading-snug text-text-faint">
        <b className="font-semibold">Active</b> = used the app on at least one day that month. <b className="font-semibold">Came back</b> = active this month and also the
        month before, out of everyone who was active the month before (the closest thing to retention). <b className="font-semibold">Joined</b> = new sign-ups;{' '}
        <b className="font-semibold">Accounts</b> = all accounts by the end of the month. Notes, To-dos and List items are what was saved that month. Calendar months in your time zone (Active uses UTC days). A dash means that table isn&apos;t available yet. Problems are not here: their
        details are only kept for 30 days (see Overview).
      </p>
    </>
  )
}

// ---------------------------------------------------------------- Launch

function csvCell(v: unknown) {
  const t = String(v ?? '')
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

function downloadCsv(name: string, rows: (string | number | boolean | null | undefined)[][]) {
  const blob = new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function Funnel({ f }: { f: AdminLaunch['funnel'] }) {
  const t = f.totals
  const steps: [string, number][] = [
    ['Opened the landing page', t.landing],
    ['Tried the sentence box', t.try],
    ['Tapped "Try it free" or the waitlist', t.cta],
    ['Opened sign-in', t.login],
    ['Started signing up', t.signup_start],
    ['Accounts created (30 days)', t.accounts],
  ]
  const top = Math.max(1, t.landing)
  return (
    <Card icon={Gauge} title="Visitors, last 30 days">
      {t.landing === 0 && t.login === 0 ? (
        <p className="text-[0.875rem] leading-snug text-text-muted">No visits counted yet. Share the link as <span className="font-mono">/?src=linkedin-post1</span> to see where people come from. Open it as <span className="font-mono">?src=me</span> to look at it yourself without counting.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {steps.map(([label, n]) => (
            <li key={label}>
              <div className="flex items-baseline justify-between text-[0.875rem]"><span className="text-text-muted">{label}</span><span className="font-semibold tabular-nums">{n}</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-bg-hover"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (n / top) * 100)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[0.75rem] leading-snug text-text-faint">Each visitor counts once per step (a random id in their browser; no name, address or account is kept). Accounts created is every real new account, however they found you.</p>
      <p className="mt-3 text-[0.8125rem] font-medium">Last 7 days</p>
      <div className="mt-1 overflow-x-auto"><table className="w-full text-left text-[0.8125rem] tabular-nums">
        <thead className="text-text-faint"><tr><th className="py-1 pr-3 font-medium">Day</th><th className="pr-3 font-medium">Visited</th><th className="pr-3 font-medium">Tapped</th><th className="pr-3 font-medium">Sign-in</th><th className="pr-3 font-medium">Started</th><th className="font-medium">Accounts</th></tr></thead>
        <tbody>{f.days.map((d) => (<tr key={d.day} className="border-t border-border"><td className="py-1 pr-3 text-text-muted">{d.day.slice(5)}</td><td className="pr-3">{d.landing}</td><td className="pr-3">{d.cta}</td><td className="pr-3">{d.login}</td><td className="pr-3">{d.signup_start}</td><td>{d.accounts}</td></tr>))}</tbody>
      </table></div>
      {f.sources.length > 0 && (
        <>
          <p className="mt-4 text-[0.8125rem] font-medium">Where they came from</p>
          <ul className="mt-1 flex flex-col divide-y divide-border text-[0.8125rem]">
            {f.sources.map((s) => (<li key={s.src} className="flex items-baseline justify-between gap-3 py-1.5"><span className="truncate font-mono text-text-muted">{s.src}</span><span className="shrink-0 tabular-nums">{s.landing} visited · {s.cta} tapped · {s.signup_start} started</span></li>))}
          </ul>
        </>
      )}
    </Card>
  )
}

function Launch() {
  const { data: l, isLoading } = useAdminLaunch()
  const admit = useAdmitWaitlist()
  const [copied, setCopied] = useState(false)
  if (isLoading || !l) return <p className="text-sm text-text-muted">Loading…</p>
  const full = !l.seats.open
  const quiet = l.holders.filter((h) => !h.activated).length
  const exportAll = () =>
    downloadCsv('myconfia-launch.csv', [
      ['List', 'Seat', 'Email', 'Took the seat / joined', 'Last used', 'Days used', 'Notes', 'To-dos', 'Questions', 'Problems', 'State'],
      ...l.holders.map((h) => ['Seat holder', h.seat, h.email, h.claimed_at, h.last_used, h.days_used, h.notes, h.todos, h.questions, h.problems, h.activated ? 'Saved a note' : 'No note yet']),
      ...l.others.map((o) => ['Needs a look', '', o.email, o.joined, o.last_used, o.days_used, o.notes, o.todos, o.questions, o.problems, o.state]),
      ...l.waitlist.map((w) => ['Waitlist', '', w.email, w.at, '', '', '', '', '', '', w.has_account ? 'Signed up, no seat' : 'Email only']),
    ])
  return (
    <>
      {!l.setup.ready && (
        <p role="alert" className="mb-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-[0.8125rem] leading-snug text-danger">
          Seats are not being counted yet. {l.setup.problem} Until then the app only follows the invite list.
        </p>
      )}
      {!l.setup.enforced && <Empty>The seat limit is switched off (SEAT_CAP is 0), so everyone can sign up.</Empty>}
      <div className="mb-4"><Funnel f={l.funnel} /></div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Tile value={`${l.seats.used} of ${l.seats.cap}`} label="Free seats taken" tone={full ? 'text-danger' : ''} sub={full ? 'Full: the landing page shows the waitlist' : `${l.seats.left} left, shown live on the landing page`} />
        <Tile value={l.today.seats} label="Joined today" sub={`${l.today.waitlist} on the waitlist today`} />
        <Tile value={`${l.totals.activated} of ${l.totals.holders}`} label="Saved a note" sub={quiet ? `${quiet} not yet: worth a nudge` : 'Everyone has'} />
        <Tile value={l.totals.waitlist} label="On the waitlist" sub={`${l.totals.existing} earlier accounts keep their place`} />
      </div>
      {l.others.length > 0 && (
        <Card icon={AlertTriangle} title={`Needs a look (${l.others.length})`}>
          <ul className="flex flex-col divide-y divide-border">
            {l.others.map((o) => (
              <li key={o.email} className="py-2.5 first:pt-0 last:pb-0">
                <p className="truncate text-[0.9375rem] font-medium">{o.email}</p>
                <p className="text-[0.8125rem] text-text-muted">{o.state} · joined {stamp(o.joined)}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.75rem] leading-snug text-text-faint">Every account made since the launch began is in exactly one list: seat holders, this list, or the waitlist. If someone you know signed up and is in none, check here first.</p>
        </Card>
      )}
      <Card icon={CheckCircle2} title={`New people, in the order they joined (${l.holders.length})`}>
        {l.holders.length === 0 ? (
          <Empty>No one has taken a seat yet. Each new person appears here the moment they open the app, and you also get an email.</Empty>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {l.holders.map((h) => (
              <li key={h.email} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-baseline gap-2">
                  <span className="flex h-6 min-w-6 flex-shrink-0 items-center justify-center rounded-full bg-accent-soft px-1.5 text-[0.75rem] font-semibold text-accent">{h.seat}</span>
                  <p className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">{h.email}</p>
                  <span className={`flex-shrink-0 text-[0.75rem] font-medium ${h.activated ? 'text-success' : 'text-text-faint'}`}>{h.activated ? 'Saved a note' : 'No note yet'}</span>
                </div>
                <p className="mt-0.5 pl-8 text-[0.8125rem] text-text-muted">
                  Joined {stamp(h.claimed_at ?? null)} · last used {h.last_used ? shortDate(h.last_used) : 'never'} · {h.days_used} {h.days_used === 1 ? 'day' : 'days'} used
                </p>
                <p className="pl-8 text-[0.8125rem] text-text-muted">
                  {h.notes} notes · {h.todos} to-dos · {h.questions} questions (30 days)
                  {h.problems > 0 && <span className="font-medium text-danger"> · {h.problems} {h.problems === 1 ? 'problem' : 'problems'}</span>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card
        icon={Database}
        title={`Waitlist (${l.waitlist.length})`}
        aside={l.waitlist.length > 0 && (
          <button
            type="button"
            className="text-accent"
            onClick={() => {
              void navigator.clipboard?.writeText(l.waitlist.map((w) => w.email).join(', ')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) }).catch(() => {})
            }}
          >
            {copied ? 'Copied' : 'Copy emails'}
          </button>
        )}
      >
        {l.waitlist.length === 0 ? (
          <Empty>No one is waiting. People are added here from the landing page form, and automatically if they sign up after the seats are gone.</Empty>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-border">
              {l.waitlist.map((w) => (
                <li key={w.email} className="flex items-center gap-2 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.9375rem]">{w.email}</p>
                    <p className="text-[0.75rem] text-text-muted">
                      {w.admitted_at ? `Let in ${shortDate(w.admitted_at)}` : w.has_account ? 'Has an account, waiting' : 'Email only: no account yet'} · joined {when(w.at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={admit.isPending}
                    onClick={() => admit.mutate({ email: w.email, admitted: !w.admitted_at })}
                    className={`pressable h-9 flex-shrink-0 rounded-full px-3.5 text-[0.8125rem] font-semibold disabled:opacity-50 ${w.admitted_at ? 'bg-bg-elevated text-text-muted' : 'bg-accent text-accent-contrast'}`}
                  >
                    {w.admitted_at ? 'Undo' : 'Let in'}
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[0.75rem] leading-snug text-text-faint">
              &ldquo;Let in&rdquo; means they get in even though the seats are full, the next time they open the app, without using one of the counted seats. If they have no
              account yet, tell them to sign up with this same email. Copy the emails and write to them yourself.
            </p>
          </>
        )}
      </Card>
      <button
        type="button"
        onClick={exportAll}
        className="pressable mb-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-bg-elevated text-[0.875rem] font-medium"
      >
        <Download size={16} strokeWidth={2} /> Download everything as CSV
      </button>
      <p className="mb-4 px-1 text-[0.75rem] leading-snug text-text-faint">
        A seat is taken when a new person first opens the app after signing up, never by test accounts, earlier accounts or the invite list. {l.totals.hidden_accounts} test{' '}
        {l.totals.hidden_accounts === 1 ? 'account is' : 'accounts are'} left out of every number in this tab and the others.{!l.setup.alert_email && ' No alert email is set, so seat emails are not being sent.'}
      </p>
    </>
  )
}

// ---------------------------------------------------------------- System

function Budget({ o }: { o: AdminOverview }) {
  return (
    <Card icon={Gauge} title="AI budget today" aside="resets 5:30 AM">
      <div className="flex flex-col gap-3.5">
        {o.budget.map((b) => (
          <div key={b.model}>
            <div className="mb-1.5 flex items-baseline justify-between text-[0.875rem]">
              <span className="font-medium">
                {shortModel(b.model)}
                {b.blocked && <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-[0.75rem] text-danger">limited now</span>}
              </span>
              <span className="text-text-muted">
                {num(b.used)} of {num(b.limit)} tokens
              </span>
            </div>
            <Bar used={b.used} limit={b.limit} />
          </div>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {o.capacity.map((c) => (
          <div key={c.action} className="rounded-xl bg-bg-elevated p-3">
            <p className="text-[1.375rem] leading-tight font-semibold">{c.left_today === null ? '-' : `≈ ${num(c.left_today)}`}</p>
            <p className="text-[0.8125rem] text-text-muted">more {c.action === 'capture' ? 'notes' : 'questions'} today</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[0.75rem] leading-snug text-text-faint">
        An estimate: what is left of the day&apos;s budget divided by what a note or question has cost on average. Backup models (below) take over when a bar fills up.
      </p>
    </Card>
  )
}

function Backup({ o }: { o: AdminOverview }) {
  const f = o.fallback
  const step = (s: string) => FEATURE_LABEL[s] ?? s
  return (
    <Card icon={LifeBuoy} title="Backup AI" aside={f.enabled ? 'on' : 'off'}>
      {!f.enabled ? (
        <Empty>Not set up: add NVIDIA_API_KEY on Render. Until then, a step Groq can&apos;t take fails with the &quot;usage limit&quot; message.</Empty>
      ) : f.calls === 0 && f.failed === 0 ? (
        <p className="text-[0.9375rem] text-text-muted">Not needed today so far: Groq took everything.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-[0.875rem] text-text-muted">
          <li>
            <span className="text-[1.375rem] font-semibold text-text tabular-nums">{num(f.calls)}</span> {f.calls === 1 ? 'call' : 'calls'} went to a backup model
            {f.steps.length > 0 && <> ({f.steps.map((s) => `${step(s.step)} ${num(s.count)}`).join(', ')})</>}
          </li>
          {f.failed > 0 && (
            <li className="text-danger">
              A backup also failed {plural(f.failed, 'time')}
              {f.last_failure ? ` - last: ${f.last_failure}` : ''}.
            </li>
          )}
          {f.models.map((m) => (
            <li key={m.model}>
              {m.model.replace('nvidia/', '')}: {plural(m.notes, 'call')}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Handled({ o }: { o: AdminOverview }) {
  if (o.handled.length === 0) return null
  return (
    <Card title="Limits the app handled itself">
      <ul className="flex flex-col gap-1.5 text-[0.875rem]">
        {o.handled.map((h) => (
          <li key={h.title} className="flex items-baseline justify-between gap-3">
            <span>{h.title}</span>
            <span className="flex-shrink-0 text-text-muted">{plural(h.count, 'time')}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[0.75rem] leading-snug text-text-faint">Nobody was stopped: another model took over, or search used keywords. These are not problems unless the numbers keep growing.</p>
    </Card>
  )
}

function Storage({ o }: { o: AdminOverview }) {
  const s = o.storage
  const total = s.note_bytes + s.task_bytes + s.document_bytes + s.index_bytes
  const rows = [
    { label: 'notes', n: s.notes, b: s.note_bytes },
    { label: 'to-dos', n: s.tasks, b: s.task_bytes },
    { label: 'documents', n: s.documents, b: s.document_bytes },
    { label: 'search index', n: s.index_chunks, b: s.index_bytes },
  ]
  return (
    <Card icon={Database} title="Stored by everyone · all time" aside={s.available ? bytes(total) : undefined}>
      {!s.available ? (
        <Empty>Run scripts/migration_43_admin_storage.sql to see storage.</Empty>
      ) : (
        <table className="w-full text-left text-[0.8125rem]">
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-border first:border-t-0">
                <td className="py-1.5">{r.label}</td>
                <td className="py-1.5 text-right text-text-muted">{num(r.n)}</td>
                <td className="py-1.5 text-right">{bytes(r.b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function Speed({ o }: { o: AdminOverview }) {
  const t = o.totals
  return (
    <Card title="Speed and AI use" aside={t.p95_ms ? `slowest 1 in 20 requests: ${(t.p95_ms / 1000).toFixed(1)}s` : undefined}>
      {o.features.length === 0 ? (
        <Empty>No AI calls today yet.</Empty>
      ) : (
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full text-left text-[0.8125rem]">
            <thead className="text-text-faint">
              <tr>
                <th className="px-1 pb-1.5 font-medium">Step</th>
                <th className="px-1 pb-1.5 font-medium">Model</th>
                <th className="px-1 pb-1.5 text-right font-medium">Calls</th>
                <th className="px-1 pb-1.5 text-right font-medium">Tokens each</th>
                <th className="px-1 pb-1.5 text-right font-medium">Typical time</th>
              </tr>
            </thead>
            <tbody>
              {o.features.map((f) => (
                <tr key={`${f.kind}${f.feature}${f.model}`} className="border-t border-border">
                  <td className="px-1 py-1.5">{featureLabel(f.feature)}</td>
                  <td className="px-1 py-1.5 text-text-muted">{shortModel(f.model)}</td>
                  <td className="px-1 py-1.5 text-right">{num(f.calls)}</td>
                  <td className="px-1 py-1.5 text-right">{f.kind === 'llm' ? num(f.avg_tokens) : '-'}</td>
                  <td className="px-1 py-1.5 text-right text-text-muted">{f.median_ms ? `${(f.median_ms / 1000).toFixed(1)}s` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function Setup({ o }: { o: AdminOverview }) {
  return (
    <Card title="Server set-up">
      <p className="flex items-center gap-2 text-[0.875rem]">
        {o.setup.push ? <CheckCircle2 size={16} className="text-success" /> : <AlertTriangle size={16} className="text-[#d9731f]" />}
        Reminder notifications (push): {o.setup.push ? 'set up' : 'not set up on this server - reminders will not arrive'}
      </p>
      {!o.setup.push && <p className="mt-1 text-[0.75rem] text-text-faint">Add VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT where this server runs (Render: Environment).</p>}
    </Card>
  )
}

function System({ o }: { o: AdminOverview }) {
  return (
    <>
      <Setup o={o} />
      <Budget o={o} />
      <Backup o={o} />
      <Handled o={o} />
      <Storage o={o} />
      <Speed o={o} />
    </>
  )
}

// ---------------------------------------------------------------- page

function periodCaption(o: AdminOverview) {
  const label = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  if (o.days === 1) return `Today, ${label(new Date())}`
  return `${shortDate(o.since)} to ${shortDate(new Date().toISOString())} · today and the ${o.days - 1} days before`
}

const SECTIONS: { value: Section; label: string }[] = [
  { value: 'launch', label: 'Launch' },
  { value: 'overview', label: 'Overview' },
  { value: 'people', label: 'People' },
  { value: 'feedback', label: 'Feedback' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'plans', label: 'Plans' },
  { value: 'system', label: 'System' },
]

// What time each section covers, said once under the controls.
const SCOPE: Partial<Record<Section, string>> = {
  launch: 'Live · test accounts are left out · refreshes every 30 seconds',
  feedback: 'All time',
  monthly: 'Every calendar month, kept for good',
  plans: 'Who has free access',
  system: 'Today so far (the AI budget resets daily) · storage is all time',
}

export default function AdminPage() {
  const [section, setSection] = useState<Section>('launch')
  const [days, setDays] = useState<'1' | '7' | '30'>('1')
  const periodic = section === 'overview' || section === 'people'
  // System always looks at today: the budget it reports is today's, so a longer period would only mix things up.
  const { data, isLoading, error, isFetching } = useAdminOverview(section === 'system' ? 1 : Number(days))
  const queryClient = useQueryClient()

  return (
    <div>
      <PageHeader backTo="/settings" title="Admin" />
      <div className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
        {SECTIONS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={section === t.value}
            onClick={() => setSection(t.value)}
            className={`h-10 flex-shrink-0 rounded-xl px-3 text-[0.875rem] font-medium whitespace-nowrap ${
              section === t.value ? 'bg-accent-soft text-accent ring-1 ring-accent/40' : 'bg-bg-elevated text-text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="mb-1 flex items-center gap-2">
        {periodic ? (
          <Segmented
            className="flex-1"
            value={days}
            onChange={setDays}
            options={[
              { value: '1', label: 'Today' },
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
            ]}
          />
        ) : (
          <p className="flex-1 px-1 text-[0.8125rem] text-text-muted">{SCOPE[section]}</p>
        )}
        <button
          type="button"
          onClick={() => queryClient.invalidateQueries({ queryKey: ['admin'] })}
          aria-label="Refresh"
          className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-bg-elevated text-text-muted"
        >
          <RefreshCw size={17} strokeWidth={2} className={isFetching ? 'animate-spin' : ''} />
        </button>
      </div>
      <p className="mb-4 px-1 text-[0.8125rem] text-text-muted">{periodic && data ? periodCaption(data) : ' '}</p>

      {error && <p className="mb-4 text-sm text-danger">{sayError(error)}</p>}
      {section === 'launch' ? (
        <Launch />
      ) : section === 'feedback' ? (
        <Feedback />
      ) : section === 'plans' ? (
        <AdminPlans />
      ) : section === 'monthly' ? (
        <Monthly />
      ) : (
        <>
          {isLoading && <p className="text-sm text-text-muted">Loading…</p>}
          {data && section === 'overview' && <Overview o={data} />}
          {data && section === 'people' && <People o={data} />}
          {data && section === 'system' && <System o={data} />}
        </>
      )}
    </div>
  )
}
