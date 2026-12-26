import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Bell, BellRing, Briefcase, CalendarCheck, Check, ChevronLeft, ChevronRight, Dumbbell, FolderTree, Home as HomeIcon, ListChecks, Lock, Mic, NotebookText, Plus, User } from 'lucide-react'
import { Phone } from './Screens'

// The scroll-pulling parts of the landing page. Everything here uses made-up sample data.

const reduceMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** True once the element has scrolled into view (and stays true). */
function useInView<T extends HTMLElement>(threshold = 0.35) {
  const ref = useRef<T | null>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true)
          io.disconnect()
        }
      },
      { threshold },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [seen, threshold])
  return [ref, seen] as const
}

function useWide() {
  const [wide, setWide] = useState(() => (typeof window === 'undefined' ? true : window.matchMedia('(min-width: 768px)').matches))
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const on = () => setWide(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return wide
}

/** Fades and lifts its children in when they scroll into view. */
export function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const [ref, seen] = useInView<HTMLDivElement>(0.15)
  const show = seen || reduceMotion()
  return (
    <div
      ref={ref}
      className={className}
      style={{ opacity: show ? 1 : 0, transform: show ? 'none' : 'translateY(22px)', transition: `opacity .7s ease ${delay}ms, transform .7s cubic-bezier(.2,.8,.2,1) ${delay}ms` }}
    >
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// 1. A messy head, sorted into spaces - on a loop.

const SPACES = [
  { name: 'Work', color: '#7c9cff', Icon: Briefcase },
  { name: 'Family', color: '#ff8fb8', Icon: HomeIcon },
  { name: 'Fitness', color: '#4fd1b5', Icon: Dumbbell },
  { name: 'Personal', color: '#ffc857', Icon: User },
]

// s = which space it belongs to; k = a to-do (circle) or a note; wide/narrow = where it floats while still "in your head"
// (left %, top %, tilt in degrees of the stage).
type Thought = { t: string; s: number; k: 'todo' | 'note'; wide: [number, number, number]; narrow: [number, number, number] }
const THOUGHTS: Thought[] = [
  { t: 'Send Priya the report', s: 0, k: 'todo', wide: [4, 10, -5], narrow: [3, 6, -4] },
  { t: 'Meeting now at 3 pm', s: 0, k: 'note', wide: [58, 72, 4], narrow: [48, 66, 5] },
  { t: 'Prep the Q3 numbers', s: 0, k: 'todo', wide: [34, 42, -3], narrow: [4, 82, 3] },
  { t: 'Call mom tonight', s: 1, k: 'todo', wide: [70, 8, 5], narrow: [46, 10, 4] },
  { t: 'Dad’s birthday gift', s: 1, k: 'todo', wide: [14, 66, 3], narrow: [8, 40, -3] },
  { t: 'Maya’s school form', s: 1, k: 'todo', wide: [44, 18, -4], narrow: [30, 92, -5] },
  { t: 'Leg day, 7 am', s: 2, k: 'todo', wide: [78, 48, -3], narrow: [40, 28, -4] },
  { t: 'Buy protein powder', s: 2, k: 'todo', wide: [22, 78, 4], narrow: [10, 56, 4] },
  { t: 'Reply to Raj’s email', s: 0, k: 'todo', wide: [52, 80, -5], narrow: [42, 48, 3] },
  { t: 'Electricity bill', s: 3, k: 'todo', wide: [6, 38, 4], narrow: [6, 18, 3] },
  { t: 'Idea from the walk', s: 3, k: 'note', wide: [62, 30, -4], narrow: [36, 76, -3] },
  { t: 'Renew passport', s: 3, k: 'todo', wide: [36, 66, 3], narrow: [4, 66, -4] },
]

// Each space is a panel; its items sit under the header, like the real Spaces screen.
function panel(space: number, wide: boolean) {
  return wide
    ? { left: 1 + space * 25, top: 4, width: 23.5, height: 88 }
    // equal edges all round: the same small margin top, bottom and sides, and the same gap between the four
    : { left: 1.6 + (space % 2) * 49.3, top: space < 2 ? 1.3 : 50.7, width: 47.5, height: 48 }
}
function slot(space: number, row: number, wide: boolean): [number, number] {
  const p = panel(space, wide)
  return wide ? [p.left + 1.3, 26 + row * 16] : [p.left + 2.5, p.top + 11.5 + row * 8.4]
}

export function SortStage() {
  const wide = useWide()
  const [ref, seen] = useInView<HTMLDivElement>(0.5)
  const [sorted, setSorted] = useState(false)
  const [done, setDone] = useState(false) // the first to-do gets ticked off, to show what finishing looks like

  // Mess, then sorted, then mess again - for as long as it is on screen.
  useEffect(() => {
    if (!seen) return
    if (reduceMotion()) {
      setSorted(true)
      setDone(true)
      return
    }
    let alive = true
    let t = 0
    const run = (next: boolean) => {
      if (!alive) return
      setSorted(next)
      setDone(false)
      if (next) {
        // The sorted view is the point, so it stays long enough to read every space; the mess is quick.
        t = window.setTimeout(() => {
          setDone(true)
          t = window.setTimeout(() => run(false), 6500)
        }, 5500)
      } else {
        t = window.setTimeout(() => run(true), 3000)
      }
    }
    t = window.setTimeout(() => run(true), 1500)
    return () => {
      alive = false
      window.clearTimeout(t)
    }
  }, [seen])

  return (
    <div ref={ref}>
      <div
        className="relative w-full overflow-hidden rounded-[1.75rem] border"
        style={{ height: wide ? '20.5rem' : '34rem', background: 'radial-gradient(120% 90% at 50% 0%, #2a2119 0%, #17130f 70%)', borderColor: '#3a3128' }}
      >
        {SPACES.map((sp, i) => {
          const p = panel(i, wide)
          const count = THOUGHTS.filter((th) => th.s === i).length
          const left = i === 0 && done ? count - 1 : count
          return (
            <div
              key={sp.name}
              className="absolute rounded-2xl border"
              style={{
                left: `${p.left}%`,
                top: `${p.top}%`,
                width: `${p.width}%`,
                height: `${p.height}%`,
                background: `color-mix(in srgb, ${sp.color} 9%, #17130f)`,
                borderColor: `color-mix(in srgb, ${sp.color} 32%, transparent)`,
                opacity: sorted ? 1 : 0,
                transform: sorted ? 'scale(1)' : 'scale(0.96)',
                transition: 'opacity .7s ease .35s, transform .7s cubic-bezier(.2,.8,.2,1) .35s',
              }}
            >
              <div className="flex items-center gap-2 px-3 pt-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg" style={{ background: `color-mix(in srgb, ${sp.color} 26%, transparent)`, color: sp.color }}>
                  <sp.Icon size={15} strokeWidth={2.2} />
                </span>
                <span className="text-[13px] font-semibold" style={{ color: '#f6efe6' }}>{sp.name}</span>
                <span className="ml-auto whitespace-nowrap text-[11px] font-medium" style={{ color: '#9a8c7a' }}>{left}<span className="hidden md:inline">{i === 0 && done ? ' left' : ' items'}</span></span>
              </div>
            </div>
          )
        })}

        {THOUGHTS.map((th, i) => {
          const sp = SPACES[th.s]
          const row = THOUGHTS.slice(0, i).filter((o) => o.s === th.s).length
          const [sx, sy] = slot(th.s, row, wide)
          const [mx, my, mr] = wide ? th.wide : th.narrow
          const finished = done && th.t === 'Send Priya the report'
          const ring = sp.color
          const delay = sorted ? i * 55 : 0
          const ease = `.9s cubic-bezier(.2,.8,.2,1) ${delay}ms`
          const style: CSSProperties = {
            left: `${sorted ? sx : mx}%`,
            top: `${sorted ? sy : my}%`,
            transform: `rotate(${sorted ? 0 : mr}deg)`,
            maxWidth: wide ? '21.5%' : '44%',
            background: sorted ? '#2c251e' : '#2b241d',
            borderColor: sorted ? `color-mix(in srgb, ${sp.color} 40%, transparent)` : '#43382d',
            color: sorted ? '#fbf5ec' : '#d9cdbd',
            boxShadow: sorted ? 'none' : '0 6px 14px rgba(0,0,0,.35)',
            zIndex: finished ? 5 : undefined,
            transition: `left ${ease}, top ${ease}, transform ${ease}, background .6s ease, border-color .6s ease, box-shadow .6s ease`,
          }
          return (
            <div key={th.t} className={`absolute flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-2 text-[11.5px] font-medium leading-none sm:gap-2 sm:px-2.5 sm:text-[13px] ${finished ? 'done-pop' : ''}`} style={{ ...style, ['--ring' as string]: ring }}>
              {finished && (
                <span className="done-badge absolute -top-3.5 right-1 rounded-full px-2 py-[3px] text-[10px] font-bold uppercase leading-none tracking-wide" style={{ background: sp.color, color: '#17130f' }}>
                  Done
                </span>
              )}
              {th.k === 'todo' ? (
                <span
                  className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full border-[1.5px]"
                  style={{ borderColor: sorted ? sp.color : '#8b7d6c', background: finished ? sp.color : 'transparent', transition: 'border-color .6s ease, background .3s ease' }}
                >
                  {finished && <Check size={9} strokeWidth={3.4} color="#17130f" />}
                </span>
              ) : (
                <NotebookText size={14} strokeWidth={2} className="flex-shrink-0" style={{ color: sorted ? sp.color : '#8b7d6c', transition: 'color .6s ease' }} />
              )}
              <span style={{ textDecoration: finished ? 'line-through' : 'none', opacity: finished ? 0.55 : 1, transition: 'opacity .3s ease' }}>{th.t}</span>
            </div>
          )
        })}
      </div>
      <p className="mt-4 h-5 text-center text-sm font-medium text-text-muted">
        {sorted ? 'Sorted into the right spaces, as you said it.' : 'Twelve thoughts, no order.'}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// 2. Say it on Monday, ask about it later: one worked example.

const MONDAY_NOTE = 'Team sync with Priya and Anita. Launch meeting moved to Friday at 3. Anita is worried the budget will not stretch. I need to send Priya the report before then.'
const QUESTION = 'What is happening with the launch?'
const ANSWER: { label: string; text: string; tone: 'good' | 'bad' | 'todo' }[] = [
  { label: 'Decision', text: 'The launch meeting moved to Friday at 3 pm.', tone: 'good' },
  { label: 'Concern', text: 'Anita is worried the budget will not stretch.', tone: 'bad' },
  { label: 'Your next step', text: 'Send Priya the report before then.', tone: 'todo' },
]

export function AskStage() {
  const [ref, seen] = useInView<HTMLDivElement>(0.4)
  // 0 = just the Monday note, 1 = question, 2 = thinking, 3-5 = answer lines, 6 = the note it came from
  const [step, setStep] = useState(0)

  useEffect(() => {
    if (!seen) return
    if (reduceMotion()) {
      setStep(6)
      return
    }
    let alive = true
    const timers: number[] = []
    const play = () => {
      const at = (ms: number, n: number) => timers.push(window.setTimeout(() => alive && setStep(n), ms))
      at(0, 0)
      at(1100, 1)
      at(2100, 2)
      at(3100, 3)
      at(3900, 4)
      at(4700, 5)
      at(5700, 6)
      timers.push(window.setTimeout(() => alive && play(), 13500))
    }
    play()
    return () => {
      alive = false
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [seen])

  const fade = (on: boolean): CSSProperties => ({ opacity: on ? 1 : 0, transform: on ? 'none' : 'translateY(8px)', transition: 'opacity .5s ease, transform .5s ease' })
  const dot = (tone: 'good' | 'bad' | 'todo') => (tone === 'good' ? 'bg-success' : tone === 'bad' ? 'bg-danger' : 'bg-accent')

  return (
    <div ref={ref} className="grid items-stretch gap-5 lg:grid-cols-[0.8fr_1.2fr] lg:gap-8">
      <div className="flex flex-col rounded-3xl border border-border bg-bg-elevated p-5 sm:p-6">
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-text-faint">
          <NotebookText size={15} strokeWidth={2.2} /> What you said · Monday · 2026-12-07
        </div>
        <p className="text-lg leading-relaxed">“{MONDAY_NOTE}”</p>
        <p className="mt-auto pt-5 text-sm text-text-muted">Said once, in a few seconds. Never reread, never sorted by hand.</p>
      </div>

      <div className="rounded-3xl border border-border bg-bg-card p-4 shadow-card sm:p-6" style={{ minHeight: '22rem' }}>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-text-faint">Days later</div>
        <div className="mb-4 flex justify-end" style={fade(step >= 1)}>
          <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[0.9375rem] font-medium leading-snug text-accent-contrast">{QUESTION}</div>
        </div>
        {step === 2 && (
          <div className="flex gap-1 px-1 py-2" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </div>
        )}
        <div className="max-w-[96%] rounded-2xl rounded-bl-md border border-border bg-bg-elevated p-4" style={fade(step >= 3)}>
          <div className="flex flex-col gap-3">
            {ANSWER.map((r, i) => (
              <div key={r.label} className="flex items-start gap-3" style={fade(step >= 3 + i)}>
                <span className="flex w-[7.5rem] flex-shrink-0 items-center gap-2 pt-0.5 text-sm font-semibold">
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dot(r.tone)}`} /> {r.label}
                </span>
                <span className="leading-snug">{r.text}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 border-t border-border pt-3" style={fade(step >= 6)}>
            <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-text-faint">Answered from your note</div>
            <div className="flex items-center gap-3 rounded-xl border border-border bg-bg-card p-2.5">
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg" style={{ background: 'color-mix(in srgb, #7c9cff 24%, transparent)' }}>
                <NotebookText size={17} strokeWidth={2} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold leading-tight">Team sync, launch meeting</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-text-muted">
                  <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ background: '#7c9cff' }} /> Work · Monday · 2026-12-07
                </span>
              </span>
              <Check size={16} strokeWidth={2.6} className="ml-auto flex-shrink-0 text-success" />
            </div>
          </div>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-text-faint">A sample from made-up notes. Your answers come only from what you have actually saved.</p>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// 3. Five things that make it feel different: one card style, one accent, a small picture in each.

function Tile({ Icon, title, body, children, className = '', delay = 0 }: { Icon: typeof Mic; title: string; body: string; children: ReactNode; className?: string; delay?: number }) {
  return (
    <Reveal delay={delay} className={className}>
      <div className="flex h-full flex-col rounded-3xl border border-border bg-bg-card p-6">
        <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Icon size={20} strokeWidth={2.1} />
        </span>
        <h3 className="text-xl font-semibold tracking-tight">{title}</h3>
        <p className="mt-1.5 leading-relaxed text-text-muted">{body}</p>
        <div className="mt-auto pt-6">
          <div className="flex min-h-[6.75rem] items-center rounded-2xl bg-bg-elevated px-4 py-3" aria-hidden="true">
            {children}
          </div>
        </div>
      </div>
    </Reveal>
  )
}

export function FeatureTiles() {
  const bars = [6, 14, 9, 22, 12, 28, 16, 24, 10, 20, 8, 26, 14, 18, 7, 12, 22, 10, 16, 8, 24, 12, 18, 9]
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <Tile Icon={Mic} title="Talk, or type" body="One box for everything. It knows if you are logging a note, adding a to-do or asking a question.">
        <div className="flex w-full items-center gap-4">
          <span className="relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast">
            <span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-25" />
            <Mic size={19} strokeWidth={2.2} className="relative" />
          </span>
          <div className="flex min-w-0 flex-1 items-center justify-between gap-[3px]">
            {bars.slice(0, 20).map((h, i) => (
              <span key={i} className="w-[4px] rounded-full bg-accent" style={{ height: `${h * 1.4}px`, opacity: 0.5 + (h % 5) * 0.1 }} />
            ))}
          </div>
        </div>
      </Tile>
      <Tile Icon={FolderTree} title="It files itself" body="Each thing lands in the right space. Wrong guess? Move it in a tap, or undo the lot." delay={80}>
        <div className="flex flex-wrap gap-2">
          {SPACES.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg-card px-3 py-1 text-sm font-medium">
              <span className="h-2 w-2 rounded-full" style={{ background: s.color }} /> {s.name}
            </span>
          ))}
          <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-border-strong px-3 py-1 text-sm font-medium text-text-muted">
            <Plus size={13} strokeWidth={2.4} /> Your own
          </span>
        </div>
      </Tile>
      <Tile Icon={ListChecks} title="Pulls out what matters" body="Decisions, concerns and deadlines are lifted out of what you said.">
        <div className="flex w-full flex-col gap-1.5 text-[13px]">
          <span className="flex items-center gap-2"><span className="h-2 w-2 flex-shrink-0 rounded-full bg-success" /><b className="w-[4.5rem] flex-shrink-0 font-semibold">Decision</b><span className="truncate text-text-muted">Moved to Friday, 3 pm</span></span>
          <span className="flex items-center gap-2"><span className="h-2 w-2 flex-shrink-0 rounded-full bg-danger" /><b className="w-[4.5rem] flex-shrink-0 font-semibold">Concern</b><span className="truncate text-text-muted">Report not sent yet</span></span>
        </div>
      </Tile>
      <Tile Icon={BellRing} title="Kind reminders" body="A nudge when you pick, and a gentle check-in if you have been away." delay={80}>
        <div className="flex items-center gap-3 text-[13px] leading-snug">
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast"><Bell size={15} fill="currentColor" /></span>
          <span className="text-text-muted">It has been a few days. Anything on your mind?</span>
        </div>
      </Tile>
      <Tile Icon={CalendarCheck} title="Today, in order" body="Overdue, due today and urgent, with a bell on what has a reminder." delay={0}>
        <div className="flex w-full flex-col gap-1.5 text-[13px]">
          <span className="flex items-center gap-2"><span className="h-2 w-2 flex-shrink-0 rounded-full bg-danger" /><b className="w-[4.5rem] flex-shrink-0 font-semibold text-danger">Overdue</b><span className="truncate text-text-muted">Electricity bill</span></span>
          <span className="flex items-center gap-2"><span className="h-2 w-2 flex-shrink-0 rounded-full bg-accent" /><b className="w-[4.5rem] flex-shrink-0 font-semibold">Today</b><span className="flex-1 truncate text-text-muted">Call mom</span><Bell size={13} className="flex-shrink-0 text-accent" fill="currentColor" /></span>
          <span className="flex items-center gap-2"><span className="h-2 w-2 flex-shrink-0 rounded-full bg-text-faint" /><b className="w-[4.5rem] flex-shrink-0 font-semibold">Upcoming</b><span className="truncate text-text-muted">Leg day</span></span>
        </div>
      </Tile>
      <Tile Icon={Lock} title="Yours alone" body="Private by design. Your notes are encrypted, and we never train AI models on them." delay={160}>
        <div className="flex flex-col gap-1.5 text-[13px] text-text-muted">
          <span className="flex items-center gap-2"><Check size={14} strokeWidth={2.6} className="text-success" /> Encrypted in transit and at rest</span>
          <span className="flex items-center gap-2"><Check size={14} strokeWidth={2.6} className="text-success" /> We never train AI on your notes</span>
          <span className="flex items-center gap-2"><Check size={14} strokeWidth={2.6} className="text-success" /> Answers use only your notes</span>
          <span className="flex items-center gap-2"><Check size={14} strokeWidth={2.6} className="text-success" /> Delete everything, any time</span>
        </div>
      </Tile>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// 4. Who it is for.

const PEOPLE = [
  { who: 'Right after a call', line: '“Five meetings today. I will never remember who agreed to what.”', fix: 'Say it out loud as you walk out, or type a line. It is written up, filed and turned into to-dos before the next meeting starts.' },
  { who: 'Little lists', line: '“Books to read, things to buy, places to try.”', fix: 'Say “add Dune to my reading list” and it lands on the list. No note, no fuss.' },
  { who: 'Sunday night', line: '“What is actually due this week?”', fix: 'Open Today. Overdue, due and urgent, already in order.' },
]

export function Moments() {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {PEOPLE.map((p, i) => (
        <Reveal key={p.who} delay={i * 90}>
          <div className="flex h-full flex-col rounded-3xl border border-border bg-bg-card p-6">
            <span className="mb-5 inline-flex w-fit rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent">{p.who}</span>
            <p className="text-[1.375rem] font-medium leading-snug tracking-tight" style={{ textWrap: 'balance' }}>{p.line}</p>
            <p className="mt-auto pt-6 leading-relaxed text-text-muted">{p.fix}</p>
          </div>
        </Reveal>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// 5. "Follow one message through the app": four phones. On a phone one fills the width and a big arrow (plus dots) leads to the next -
// a half-visible second phone was not telling visitors there was more to swipe to. From tablet width up they sit in a grid.

export type Step = { n: string; t: string; d: string; screen: ReactNode; label: string }

export function HowItWorks({ steps }: { steps: Step[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)

  const go = (n: number) => {
    const el = scroller.current
    const slide = el?.children[Math.max(0, Math.min(steps.length - 1, n))] as HTMLElement | undefined
    if (!el || !slide) return
    el.scrollTo({ left: slide.offsetLeft - (el.clientWidth - slide.offsetWidth) / 2, behavior: reduceMotion() ? 'auto' : 'smooth' })
  }
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const mid = el.scrollLeft + el.clientWidth / 2
    let best = 0
    let gap = Infinity
    Array.from(el.children).forEach((c, k) => {
      const h = c as HTMLElement
      const d = Math.abs(h.offsetLeft + h.offsetWidth / 2 - mid)
      if (d < gap) {
        gap = d
        best = k
      }
    })
    setAt(best)
  }
  const last = steps.length - 1

  return (
    <div className="relative mt-12">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="no-scrollbar relative -mx-5 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-4 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-12 sm:overflow-visible sm:px-0 xl:grid-cols-4"
      >
        {steps.map((s) => (
          <div key={s.n} className="flex w-full flex-shrink-0 snap-center justify-center sm:w-auto sm:min-w-0 sm:flex-shrink sm:justify-start">
            <div className="w-[256px] text-left sm:w-auto">
              <Phone scale={0.82} label={s.label}>{s.screen}</Phone>
              <div className="mt-6 flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-text text-sm font-semibold text-bg">{s.n}</span>
                <h3 className="text-lg font-semibold tracking-tight">{s.t}</h3>
              </div>
              <p className="mt-1.5 max-w-[17rem] leading-relaxed text-text-muted">{s.d}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Phones only: back and next sit on the two sides of the screen, level with its middle, so nobody has to scroll down to
          find them. The dots and "Step 2 of 4" stay quietly underneath. */}
      <button
        type="button"
        onClick={() => go(at - 1)}
        aria-label={at > 0 ? `Back: ${steps[at - 1].t}` : 'Back'}
        disabled={at === 0}
        className={`absolute left-0 top-[254px] z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-border-strong bg-bg-card/90 text-text-muted shadow-card backdrop-blur sm:hidden ${at === 0 ? 'invisible' : ''}`}
      >
        <ChevronLeft size={20} strokeWidth={2.4} />
      </button>
      <button
        type="button"
        onClick={() => go(at + 1)}
        aria-label={at < last ? `Next: ${steps[at + 1].t}` : 'Next'}
        disabled={at >= last}
        className={`absolute right-0 top-[254px] z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-accent-contrast shadow-card sm:hidden ${at >= last ? 'invisible' : ''}`}
      >
        <ChevronRight size={20} strokeWidth={2.6} className="step-hint" />
      </button>
      <div className="mt-1 flex flex-col items-center gap-2 sm:hidden">
        <div className="flex items-center gap-2" role="tablist" aria-label="Steps">
          {steps.map((s, k) => (
            <button
              key={s.n}
              type="button"
              role="tab"
              aria-selected={k === at}
              aria-label={`Step ${s.n}: ${s.t}`}
              onClick={() => go(k)}
              className={`h-2 rounded-full transition-all ${k === at ? 'w-6 bg-accent' : 'w-2 bg-border-strong'}`}
            />
          ))}
        </div>
        <p className="text-[0.8125rem] text-text-faint">{`Step ${at + 1} of ${steps.length}`}</p>
      </div>
    </div>
  )
}
