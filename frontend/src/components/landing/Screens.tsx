import { useEffect, useState, type ReactNode } from 'react'
import { Bell, BookOpen, Briefcase, Check, Dumbbell, Home as HomeIcon, LayoutGrid, Mic, NotebookText, Plus, Search, Undo2, User } from 'lucide-react'
import ConfiaLogo from '../ConfiaLogo'

// Pictures of the app for the landing page, drawn in code (not screenshots) from the app's own colours, so
// they stay sharp at any size and follow light/dark. The people and notes in them are made up.

const W = 300
const H = 620

// A phone-shaped frame. Everything inside is laid out at 300 x 620 and the whole thing is scaled to `scale`.
export function Phone({ children, scale = 1, label }: { children: ReactNode; scale?: number; label: string }) {
  return (
    <div style={{ width: W * scale, height: H * scale }} className="flex-shrink-0" role="img" aria-label={label}>
      <div
        style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: 'top left' }}
        className="relative overflow-hidden rounded-[40px] border-[4px] border-[#2b2825] bg-bg text-text shadow-[0_22px_44px_-22px_rgba(40,30,20,0.32)]"
      >
        <div className="absolute left-1/2 top-2 z-20 h-[16px] w-[64px] -translate-x-1/2 rounded-full bg-[#2b2825]" />
        <div className="flex h-full flex-col pt-9" aria-hidden="true">
          {children}
        </div>
      </div>
    </div>
  )
}

export function Tabs({ active }: { active: 'today' | 'home' | 'spaces' }) {
  const items = [
    { id: 'today', label: 'Today', Icon: Check },
    { id: 'home', label: 'Home', Icon: HomeIcon },
    { id: 'spaces', label: 'Spaces', Icon: LayoutGrid },
  ] as const
  return (
    <div className="flex items-center justify-around border-t border-border bg-bg px-4 pb-3 pt-2">
      {items.map(({ id, label, Icon }) => (
        <span key={id} className={`flex flex-col items-center gap-0.5 text-[9px] font-medium ${active === id ? 'text-accent' : 'text-text-faint'}`}>
          <span className={`flex h-6 w-10 items-center justify-center rounded-full ${active === id ? 'bg-accent-soft' : ''}`}>
            <Icon size={13} strokeWidth={2} />
          </span>
          {label}
        </span>
      ))}
    </div>
  )
}

export function Composer({ text, sending }: { text?: string; sending?: boolean }) {
  return (
    <div className="flex items-end gap-2 px-3 pb-2 pt-1.5">
      <span className={`flex min-w-0 flex-1 border border-border-strong bg-bg-card px-3 text-[11px] shadow-card ${text ? 'min-h-8 items-end rounded-2xl py-2' : 'h-8 items-center rounded-full'}`}>
        {text ? (
          <span className="min-w-0 flex-1 break-words leading-snug text-text">
            {text}
            <i className="ml-px inline-block h-3 w-px translate-y-0.5 animate-pulse bg-text" />
          </span>
        ) : (
          <span className="leading-none text-text-faint">Log a note or ask anything</span>
        )}
        <span className="ml-auto flex-shrink-0 pl-2 leading-none text-text-faint">@</span>
      </span>
      <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full ${sending ? 'bg-accent text-accent-contrast' : 'bg-bg-card text-accent'} border border-border-strong`}>
        <Mic size={13} strokeWidth={2.2} />
      </span>
    </div>
  )
}

export function Header({ title }: { title?: string }) {
  return (
    <div className="flex items-center justify-between px-4 pb-1.5">
      {title ? (
        <span className="text-[22px] font-semibold tracking-tight">{title}</span>
      ) : (
        <span className="flex items-center gap-1.5 text-[13px] font-semibold">
          <ConfiaLogo size={18} className="text-text" /> MyConfía
        </span>
      )}
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft text-[10px] font-semibold text-brand-ink">S</span>
    </div>
  )
}

export function Bubble({ children }: { children: ReactNode }) {
  return <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-bg-elevated px-3 py-2 text-[11.5px] leading-snug">{children}</div>
}

// The bell on a to-do: grey and empty when it only has a due date, orange and filled when a reminder is set.
function ReminderBell({ on, size = 11 }: { on: boolean; size?: number }) {
  return <Bell size={size} strokeWidth={2} className={`flex-shrink-0 ${on ? 'text-accent' : 'text-text-faint'}`} fill={on ? 'currentColor' : 'none'} />
}

export function SpaceHead({ name, Icon, color }: { name: string; Icon: typeof Briefcase; color: string }) {
  return (
    <div className="mb-1 mt-2 flex items-center gap-1.5 border-l-[3px] pl-2 text-[10.5px] font-semibold first:mt-0" style={{ borderColor: color, color }}>
      <Icon size={11} /> Space: {name}
      <span className="ml-auto rounded-full bg-success/10 px-1.5 py-0.5 text-[8.5px] font-semibold text-success">Filed</span>
    </div>
  )
}

export function Row({ title, meta, kind, delay = 0, bell }: { title: string; meta: string; kind: 'todo' | 'note'; delay?: number; bell?: 'none' | 'set' }) {
  return (
    <div className="added-in flex items-center gap-2 rounded-xl border border-border bg-bg-card px-2.5 py-1.5" style={{ animationDelay: `${delay}ms`, animationFillMode: 'backwards' }}>
      {kind === 'todo' ? (
        <span className="h-4 w-4 flex-shrink-0 rounded-full border-[1.5px] border-text-faint" />
      ) : (
        <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
          <BookOpen size={9} strokeWidth={2.4} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11.5px] font-medium leading-tight">{title}</span>
        <span className="block truncate text-[9.5px] leading-tight text-text-muted">{meta}</span>
      </span>
      {bell && <ReminderBell on={bell === 'set'} />}
    </div>
  )
}

export const DEMO_TEXT = 'Team meeting moved to Friday at 3. Send Priya the report before then. Remind me to call mom tonight at 8. And leg day at the gym tomorrow at 7.'

// The hero demo: a note is typed, sent, sorted into a space and split into a to-do and a note - on a loop.
export function CaptureDemo({ still = false }: { still?: boolean }) {
  const [typed, setTyped] = useState(still ? '' : '')
  const [phase, setPhase] = useState<'typing' | 'sent' | 'sorting' | 'done'>(still ? 'done' : 'typing')

  useEffect(() => {
    if (still) return
    let cancelled = false
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    ;(async () => {
      await sleep(900)
      while (!cancelled) {
        setPhase('typing')
        setTyped('')
        for (let i = 1; i <= DEMO_TEXT.length && !cancelled; i++) {
          setTyped(DEMO_TEXT.slice(0, i))
          await sleep(34)
        }
        await sleep(500)
        if (cancelled) return
        setPhase('sent')
        setTyped('')
        await sleep(600)
        if (cancelled) return
        setPhase('sorting')
        await sleep(1500)
        if (cancelled) return
        setPhase('done')
        await sleep(12000)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [still])

  return (
    <>
      <Header />
      <div className="flex flex-1 flex-col justify-end gap-2.5 overflow-hidden px-3 pb-2">
        {phase !== 'typing' && <Bubble>{DEMO_TEXT}</Bubble>}
        {phase === 'sorting' && (
          <div className="added-in flex items-center gap-1.5 px-1 text-[10px] text-text-muted">
            <span className="flex gap-0.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </span>
            Finding the right space…
          </div>
        )}
        {phase === 'done' && (
          <div className="added-in rounded-2xl border border-border bg-bg-card p-2 shadow-card">
            <SpaceHead name="Work" Icon={Briefcase} color="var(--color-fun-blue)" />
            <div className="flex flex-col gap-1">
              <Row kind="todo" bell="none" title="Send Priya the report" meta="To-do · Due Friday" delay={150} />
              <Row kind="note" title="Meeting moved to Friday, 3 pm" meta="Note · Work" delay={400} />
            </div>
            <SpaceHead name="Family" Icon={HomeIcon} color="var(--color-fun-pink)" />
            <Row kind="todo" bell="set" title="Call mom" meta="To-do · Reminder today, 8:00 pm" delay={650} />
            <SpaceHead name="Fitness" Icon={Dumbbell} color="var(--color-fun-teal)" />
            <Row kind="todo" bell="none" title="Gym - leg day" meta="To-do · Due tomorrow, 7:00 am" delay={900} />
            <div className="mt-2 inline-flex items-center gap-1 rounded-full border border-border-strong px-2 py-0.5 text-[9.5px] font-medium text-text-muted">
              <Undo2 size={10} /> Undo - remove these
            </div>
          </div>
        )}
      </div>
      <Composer text={phase === 'typing' ? typed : undefined} sending={phase === 'typing' && typed.length > 0} />
      <Tabs active="home" />
    </>
  )
}

type TodayRow = { t: string; m: string; tone?: 'red' | 'pink'; reminder?: boolean }

function TodaySection({ title, rows, tone }: { title: string; rows: TodayRow[]; tone?: 'red' }) {
  return (
    <div className="mb-2">
      <div className={`mb-1 text-[9px] font-semibold uppercase tracking-wide ${tone === 'red' ? 'text-danger' : 'text-text-faint'}`}>{title} · {rows.length}</div>
      <div className="flex flex-col gap-1">
        {rows.map((r) => (
          <div key={r.t} className="flex items-center gap-2 rounded-xl border border-border bg-bg-card px-2.5 py-1.5">
            <span className={`h-4 w-4 flex-shrink-0 rounded-full border-[1.5px] ${r.tone === 'pink' ? 'border-them-task' : 'border-text-faint'}`} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11.5px] font-medium leading-tight">{r.t}</span>
              <span className={`block truncate text-[9.5px] leading-tight ${r.tone === 'red' ? 'font-medium text-danger' : r.reminder ? 'font-medium text-accent' : 'text-text-muted'}`}>{r.m}</span>
            </span>
            <ReminderBell on={!!r.reminder} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function TodayScreen() {
  return (
    <>
      <Header />
      <div className="px-4">
        <div className="text-[22px] font-semibold leading-tight tracking-tight">Today</div>
        <div className="mb-2 text-[10px] text-text-muted">Wednesday</div>
        <div className="mb-2 flex gap-1.5 text-[10px] font-medium">
          <span className="rounded-full bg-accent px-2.5 py-1 text-accent-contrast">Today 3</span>
          <span className="rounded-full border border-border-strong px-2.5 py-1 text-text-muted">Upcoming 1</span>
          <span className="rounded-full border border-border-strong px-2.5 py-1 text-text-muted">All 4</span>
        </div>
        <div className="mb-2 flex items-center justify-between text-[10px] text-text-muted">
          <span className="flex items-center gap-1 font-semibold text-text"><Search size={11} /> Search</span>
          <span>Sort: Due date</span>
        </div>
        <TodaySection title="Overdue" tone="red" rows={[{ t: 'Pay electricity bill', m: 'Due Tuesday · Personal', tone: 'red' }]} />
        <TodaySection title="Today" rows={[{ t: 'Call mom', m: 'Reminder 8:00 pm · Family', reminder: true }]} />
        <TodaySection title="High priority" rows={[{ t: 'Send Priya the report', m: 'Due Friday · Work', tone: 'pink' }]} />
        <TodaySection title="Upcoming" rows={[{ t: 'Gym - leg day', m: 'Due tomorrow, 7:00 am · Fitness' }]} />
      </div>
      <div className="flex-1" />
      <Tabs active="today" />
    </>
  )
}

const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`

// One space tile, as in the app: icon, name, what needs attention, how many are pending and how many notes it holds.
function Tile({ name, Icon, color, flag, pending, notes }: { name: string; Icon: typeof Briefcase; color: string; flag?: { label: string; color: string }; pending: number; notes: number }) {
  return (
    <div className="flex min-h-[150px] flex-col overflow-hidden rounded-3xl border border-border bg-bg-card p-3 shadow-card" style={{ backgroundImage: `linear-gradient(160deg, ${tint(color, 14)}, transparent 62%)` }}>
      <span className="flex h-8 w-8 items-center justify-center rounded-xl" style={{ background: tint(color, 16), color }}>
        <Icon size={16} strokeWidth={2.1} />
      </span>
      <span className="mt-2 text-[14px] font-semibold leading-tight tracking-tight">{name}</span>
      <span className="mt-auto flex flex-col gap-1.5 pt-2">
        <span className="flex h-[18px] gap-1">
          {flag && (
            <span className="inline-flex items-center whitespace-nowrap rounded-full px-1.5 text-[9.5px] font-semibold" style={{ background: tint(flag.color, 16), color: flag.color }}>
              {flag.label}
            </span>
          )}
        </span>
        <span className="flex items-end justify-between">
          <span className="leading-none">
            <span className="text-[22px] font-bold tracking-tight">{pending}</span>
            <span className="ml-1 text-[10px] text-text-muted">pending</span>
          </span>
          <span className="flex items-center gap-0.5 pb-0.5 text-[9.5px] text-text-faint">
            <NotebookText size={11} /> {notes}
          </span>
        </span>
      </span>
    </div>
  )
}

export function SpacesScreen() {
  const urgent = { label: '1 urgent', color: 'var(--sb-prio-normal)' }
  const overdue = { label: '1 overdue', color: 'var(--sb-prio-high)' }
  return (
    <>
      <Header />
      <div className="px-4">
        <div className="text-[22px] font-semibold leading-tight tracking-tight">Spaces</div>
        <div className="mb-3 text-[10px] text-text-muted">Everything you say, filed where it belongs.</div>
        <div className="grid grid-cols-2 gap-2.5">
          <Tile name="Work" Icon={Briefcase} color="var(--color-fun-blue)" flag={urgent} pending={3} notes={6} />
          <Tile name="Family" Icon={HomeIcon} color="var(--color-fun-pink)" flag={urgent} pending={2} notes={5} />
          <Tile name="Fitness" Icon={Dumbbell} color="var(--color-fun-teal)" pending={2} notes={4} />
          <Tile name="Personal" Icon={User} color="var(--color-fun-sky)" flag={overdue} pending={1} notes={3} />
        </div>
        {/* Four are only examples: a space can be made for anything (a trip, a hobby, a child's school). */}
        <div className="mt-2.5 flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border-strong text-[11px] font-medium text-text-muted">
          <Plus size={13} strokeWidth={2.4} /> New space - make one for anything
        </div>
      </div>
      <div className="flex-1" />
      <Tabs active="spaces" />
    </>
  )
}

export function AskScreen() {
  return (
    <>
      <Header />
      <div className="flex flex-1 flex-col justify-end gap-2.5 overflow-hidden px-3 pb-2">
        <Bubble>What is happening with the Friday meeting?</Bubble>
        <div className="rounded-2xl border border-border bg-bg-card p-3 text-[11px] leading-snug shadow-card">
          <p>The team meeting moved to Friday at 3 pm. You still need to send Priya the report before then.</p>
          <div className="mt-2 flex flex-col gap-1.5">
            <div className="flex gap-1.5"><span className="mt-px flex-shrink-0 rounded-md bg-success/10 px-1.5 py-0.5 text-[8.5px] font-semibold text-success">Decision</span><span>Meeting moved to Friday, 3 pm</span></div>
            <div className="flex gap-1.5"><span className="mt-px flex-shrink-0 rounded-md bg-danger/10 px-1.5 py-0.5 text-[8.5px] font-semibold text-danger">Concern</span><span>Report not sent to Priya yet</span></div>
          </div>
          <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-bg-elevated px-2 py-1.5 text-[9.5px] text-text-muted">
            <BookOpen size={10} className="text-accent" /> From your note · Work · Monday
          </div>
        </div>
        <div className="px-1 text-[9px] text-text-faint">Answers come only from what you have saved.</div>
      </div>
      <Composer />
      <Tabs active="home" />
    </>
  )
}
