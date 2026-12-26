import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Bell, Check, FolderOpen, ListChecks, Loader2, NotebookText } from 'lucide-react'
import { useSeats, useTryIt, type TryItem } from '../../api/launch'
import { ApiError } from '../../api/client'
import { track } from '../../lib/track'

// "Try it" for someone who has not signed up: type one sentence and see how MyConfía would file it. The sentence is sent to
// POST /api/launch/try, which shows the result and saves nothing; it is limited per address and per day (api/routers/launch.py).

const EXAMPLES = ['Remind me to call mom tonight at 8', 'Pay the electricity bill by Friday', 'Met Rohan, he will send the proposal next week']
const MAX = 200
const START = '/login?mode=signup'

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function when(item: TryItem): string | null {
  if (!item.date) return null
  const [y, m, d] = item.date.split('-').map(Number)
  const day = new Date(y, m - 1, d)
  const diff = Math.round((day.getTime() - new Date(localDay() + 'T00:00:00').getTime()) / 86_400_000)
  let label = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday'
    : diff > 1 && diff < 7 ? day.toLocaleDateString(undefined, { weekday: 'long' }) : day.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  if (item.time) {
    const [hh, mm] = item.time.split(':').map(Number)
    label += `, ${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`
  }
  return label
}

export default function TryBox() {
  const run = useTryIt()
  const { data: seats } = useSeats()
  const full = !!seats?.configured && !seats.open
  const [text, setText] = useState('')
  const items = run.data?.items

  const submit = (e?: FormEvent, override?: string) => {
    e?.preventDefault()
    const sentence = (override ?? text).trim()
    if (sentence.length < 3 || run.isPending) return
    track('try')
    run.mutate({ text: sentence, today: localDay() })
  }

  const problem = run.error instanceof ApiError
    ? run.error.status === 429 ? 'That is plenty of tries for now. Create a free account to keep going.' : run.error.message
    : run.error ? 'That did not work this time. Try again.' : ''

  return (
    <section id="try" className="scroll-mt-14 mx-auto max-w-6xl px-5 py-14 lg:py-20">
      <div className="mx-auto max-w-2xl rounded-3xl border border-border bg-bg-card p-5 shadow-card sm:p-7">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-accent">Try it, no sign-up</p>
        <h2 className="text-2xl font-semibold leading-tight tracking-[-0.02em] sm:text-3xl" style={{ textWrap: 'balance' }}>
          Type one thing. See where it goes.
        </h2>
        <form onSubmit={submit} className="mt-5">
          <label htmlFor="try-text" className="sr-only">Something to remember</label>
          <textarea
            id="try-text"
            rows={2}
            maxLength={MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e) }}
            placeholder="Remind me to call mom tonight at 8"
            className="w-full resize-none rounded-2xl border border-border-strong bg-bg px-4 py-3 text-base text-text placeholder:text-text-faint focus:border-accent focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {EXAMPLES.map((ex) => (
              <button key={ex} type="button" onClick={() => { setText(ex); submit(undefined, ex) }} className="pressable rounded-full border border-border bg-bg-elevated px-3 py-1.5 text-left text-[0.8125rem] text-text-muted">
                {ex}
              </button>
            ))}
          </div>
          <button type="submit" disabled={run.isPending || text.trim().length < 3} className="pressable mt-4 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent px-6 text-base font-semibold text-accent-contrast shadow-card hover:bg-accent-hover disabled:opacity-60">
            {run.isPending ? <><Loader2 size={18} className="animate-spin" /> Filing it…</> : 'File it'}
          </button>
        </form>

        <div aria-live="polite" className="mt-5">
          {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
          {items && items.length === 0 && (
            <p className="text-[0.9375rem] text-text-muted">That did not look like something to remember. Try a to-do, or something that happened.</p>
          )}
          {items && items.length > 0 && (
            <>
              <ul className="flex flex-col gap-2.5">
                {items.map((it, i) => {
                  const w = when(it)
                  return (
                    <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-bg p-3.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                        {it.kind === 'todo' ? <ListChecks size={18} strokeWidth={2.2} /> : <NotebookText size={18} strokeWidth={2.2} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[0.9375rem] font-medium leading-snug">{it.text}</p>
                        <p className="text-xs text-text-muted">{it.kind === 'todo' ? 'To-do' : 'Note'}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {w && <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-text"><Bell size={12} strokeWidth={2.4} /> {w}</span>}
                        <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs font-medium text-text-muted"><FolderOpen size={12} strokeWidth={2.4} /> {it.space}</span>
                      </div>
                    </li>
                  )
                })}
              </ul>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="flex items-center gap-1.5 text-sm text-text-muted"><Check size={15} strokeWidth={2.6} className="text-success" /> Nothing was saved. This is only a preview.</p>
                {full ? (
                  <button type="button" onClick={() => document.getElementById('join')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="pressable inline-flex items-center gap-1.5 text-sm font-semibold text-accent">
                    Join the waitlist to keep it <ArrowRight size={15} strokeWidth={2.4} />
                  </button>
                ) : (
                  <Link to={START} onClick={() => track('cta')} className="pressable inline-flex items-center gap-1.5 text-sm font-semibold text-accent">
                    Create a free account to keep it <ArrowRight size={15} strokeWidth={2.4} />
                  </Link>
                )}
              </div>
            </>
          )}
        </div>
        <p className="mt-4 text-xs text-text-faint">Your sentence is sent to an AI model to make this preview. MyConfía does not save it.</p>
      </div>
    </section>
  )
}
