import { useEffect, useState } from 'react'
import { ArrowUpDown, Check, CheckCircle2, ChevronDown, X } from 'lucide-react'
import { useDeleteItem, useTasks, useUpdateTaskStatus } from '../api/tasks'
import type { Task } from '../api/types'
import Button from '../components/Button'
import Chip, { ChipRow } from '../components/Chip'
import DragToSpace, { Draggable } from '../components/DragToSpace'
import InitiativeBar from '../components/InitiativeBar'
import ItemRow from '../components/ItemRow'
import ItemSheet from '../components/ItemSheet'
import PageHeader from '../components/PageHeader'
import TodayComposer from '../components/TodayComposer'
import QuickAdd from '../components/QuickAdd'
import Sheet from '../components/Sheet'
import { useConnection } from '../lib/connection'
import { isoLocal } from '../lib/dates'
import { matchesInitiative, useInitiativeFilter } from '../lib/initiativeFilter'
import { byDue, isOverdue, openCountsByInitiative, todayIso } from '../lib/items'
import { PRIORITY_RANK, priorityOf, taskInitiativeId } from '../lib/taskOptions'
import { useOpenItem } from '../lib/useOpenItem'
import { STAT_ICONS, SpaceFilter, StatCards, TodaySide, type StatKey } from '../components/TodayOverview'
import { useIsDesktop } from '../lib/useIsDesktop'
import UpNext from '../components/UpNext'
import { byTimeToday, pickUpNext } from '../lib/timeline'

const UPCOMING_DAYS = 7
type View = 'today' | 'upcoming' | 'anytime'

// What you marked high first, then the nearest date and time.
const byPriorityThenDue = (a: Task, b: Task) => PRIORITY_RANK[priorityOf(a)] - PRIORITY_RANK[priorityOf(b)] || byDue(a, b) || a.id - b.id
const byLowThenDue = (a: Task, b: Task) => PRIORITY_RANK[priorityOf(b)] - PRIORITY_RANK[priorityOf(a)] || byDue(a, b) || a.id - b.id

// How the to-dos are ordered, inside every section. Overdue always stays on top, oldest first.
type SortMode = 'high' | 'low' | 'date'
const byDateOnly = (a: Task, b: Task) => byDue(a, b) || a.id - b.id
const SORTS: { id: SortMode; label: string; hint: string }[] = [
  { id: 'high', label: 'Priority: high to low', hint: 'Most important first; soonest due first among equals' },
  { id: 'low', label: 'Priority: low to high', hint: 'Least important first; soonest due first among equals' },
  { id: 'date', label: 'Due date', hint: 'Soonest due first, ignoring priority' },
]

function Section({ title, tasks, tone, ...rowProps }: {
  title: string
  tasks: Task[]
  // Today's sections: each row's time in a column on the right.
  timeline?: boolean
  tone?: 'danger'
  onToggle: (t: Task) => void
  onOpen: (t: Task) => void
  onSwipeRemove: (t: Task) => void
}) {
  if (tasks.length === 0) return null
  return (
    <section className="mb-5" aria-label={title}>
      <h3
        className={`mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide ${tone === 'danger' ? 'text-danger' : 'text-text-faint'}`}
      >
        {title}
        <span className="font-medium normal-case tracking-normal opacity-80"> · {tasks.length}</span>
      </h3>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
        {tasks.map((t) => (
          <Draggable key={t.id} task={t}>
            <ItemRow task={t} showList compactDate {...rowProps} />
          </Draggable>
        ))}
      </div>
    </section>
  )
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-6 rounded-2xl border border-dashed border-border-strong px-6 py-8 text-center">
      <CheckCircle2 size={28} strokeWidth={1.6} className="mx-auto mb-2 text-success" />
      <p className="text-[0.9375rem] text-text-muted">{title}</p>
      <p className="mt-1 text-[0.8125rem] text-text-faint">{hint}</p>
    </div>
  )
}

// What needs me, across every space, in three views (the Things way): Today - overdue, due or reminded today, and
// anything marked high priority;
// Upcoming - what's dated from tomorrow on; Anytime - the to-dos with no date, which is where the old
// Tasks list went. Everything else (a movie, a book) lives in its space. The chips at the foot narrow
// any view to one space.
export default function TodayPage() {
  const { data, error, refetch, isFetching } = useTasks('all')
  const desktop = useIsDesktop()
  const connection = useConnection()
  const offline = connection.offline || connection.unreachable
  const updateStatus = useUpdateTaskStatus()
  const deleteItem = useDeleteItem()
  // To-dos you just ticked stay where they were, struck through, until you swipe them away (or leave the page).
  const [justDone, setJustDone] = useState<Set<number>>(new Set())
  // The tab you were on survives leaving and coming back (it used to snap back to Today).
  const [view, setView] = useState<View>(() => {
    try {
      const saved = sessionStorage.getItem('confia.todayView')
      return saved === 'upcoming' || saved === 'anytime' ? saved : 'today'
    } catch {
      return 'today'
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem('confia.todayView', view)
    } catch {
      // not remembered - fine
    }
  }, [view])
  const [showDone, setShowDone] = useState(false)
  // A laptop's summary row used as a filter: only those to-dos are listed. Null = the page as usual.
  const [picked, setPicked] = useState<StatKey | null>(null)
  // By due date unless you have chosen otherwise: Today reads as a day, earliest first.
  const [sortMode, setSortMode] = useState<SortMode>(() => {
    try {
      const saved = localStorage.getItem('confia.todaySort')
      return saved === 'low' || saved === 'high' ? saved : 'date'
    } catch {
      return 'date'
    }
  })
  const [pickingSort, setPickingSort] = useState(false)
  function chooseSort(mode: SortMode) {
    setSortMode(mode)
    setPickingSort(false)
    try {
      localStorage.setItem('confia.todaySort', mode)
    } catch {
      // not remembered - fine
    }
  }
  const cmp = sortMode === 'low' ? byLowThenDue : sortMode === 'date' ? byDateOnly : byPriorityThenDue
  // Re-checks every 30 seconds so a task moves up into Overdue the minute its time passes, without a reload.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000)
    return () => window.clearInterval(timer)
  }, [])
  const everything = data?.tasks ?? []
  const [initiativeFilter] = useInitiativeFilter('today')
  const all = everything.filter((t) => matchesInitiative(initiativeFilter, taskInitiativeId(t)))
  // An item opened from a link (a chat reply, an answer's source) opens whatever view it is in.
  const sheet = useOpenItem(everything)

  const today = todayIso()
  const horizon = (() => {
    const d = new Date()
    d.setDate(d.getDate() + UPCOMING_DAYS)
    return isoLocal(d)
  })()
  const open = all.filter((t) => t.status === 'open' || (t.status === 'done' && justDone.has(t.id)))
  const dated = open.filter((t) => t.due_date).sort(cmp)
  // Overdue: the day has passed, or it is today and the time has passed. Earliest first, so the oldest is on top.
  const overdue = dated.filter((t) => isOverdue({ ...t, status: 'open' }, now)).sort(byDue) // (a one just ticked stays where it was)
  const overdueIds = new Set(overdue.map((t) => t.id))
  const dueToday = dated.filter((t) => t.due_date === today && !overdueIds.has(t.id))
  const soon = dated.filter((t) => t.due_date! > today && t.due_date! <= horizon)
  const later = dated.filter((t) => t.due_date! > horizon)
  // To-dos with no date, and not on a list (list entries stay in their space) - the Anytime view.
  const anytime = open.filter((t) => !t.due_date && !t.list_id).sort(cmp)
  // Today also holds anything you asked to be reminded about today (that isn't already due today or overdue).
  const remindedToday = open
    .filter((t) => !t.list_id && t.remind_on === today && !(t.due_date && t.due_date <= today))
    .sort(cmp)
  const todayItems = [...dueToday, ...remindedToday].sort(sortMode === 'date' ? byTimeToday(today) : cmp)
  // High-priority to-dos wherever they are in time (undated, or dated later) are pinned to Today; the ones already
  // overdue or due/reminded today are in those sections, so nothing shows twice.
  const shown = new Set([...overdue, ...todayItems].map((t) => t.id))
  const important = open.filter((t) => !t.list_id && priorityOf(t) === 'high' && !shown.has(t.id)).sort(cmp)
  const done = all.filter((t) => t.status === 'done' && !t.list_id && !justDone.has(t.id)).sort((a, b) => b.id - a.id).slice(0, 30)
  const only = desktop ? picked : null // a phone has no summary row, so nothing can be picked there
  const completed = all.filter((t) => t.status === 'done' && !t.list_id).sort((a, b) => b.id - a.id)
  const ONLY: Record<StatKey, { title: string; tasks: Task[]; none: string }> = {
    overdue: { title: 'Overdue', tasks: overdue, none: 'Nothing is overdue.' },
    today: { title: 'Due today', tasks: todayItems, none: 'Nothing is due today.' },
    week: { title: 'Next 7 days', tasks: soon, none: 'Nothing is due in the next 7 days.' },
    done: { title: 'Completed', tasks: completed, none: 'Nothing completed yet.' },
  }
  // For the summary at the top: what is still open on Today (one just ticked doesn't count), and what comes after.
  const stillOpen = [...overdue, ...todayItems, ...important].filter((t) => t.status === 'open')
  const upNext = pickUpNext(stillOpen, [...soon, ...later].filter((t) => t.status === 'open').sort(byDue), now)
  const rowProps = {
    onToggle: (t: Task) => {
      const finishing = t.status !== 'done'
      if (!t.repeat) setJustDone((prev) => new Set(finishing ? prev.add(t.id) : [...prev].filter((id) => id !== t.id)))
      updateStatus.mutate({ taskId: t.id, status: finishing ? 'done' : 'open', repeats: !!t.repeat })
    },
    onOpen: sheet.open,
    onSwipeRemove: (t: Task) => deleteItem.mutate(t.id),
  }
  const subtitle = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  const counts: Record<View, number> = { today: overdue.length + todayItems.length + important.length, upcoming: soon.length + later.length, anytime: anytime.length }
  const VIEWS: { id: View; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'anytime', label: 'Anytime' },
  ]

  return (
    <DragToSpace tasks={everything}>
    <div className="flex flex-1 flex-col">
      <PageHeader title="Today" subtitle={subtitle} showProfile />

      {desktop && data && (
        <StatCards
          selected={only}
          onSelect={setPicked}
          stats={[
            { key: 'overdue', label: 'Overdue', value: overdue.length, Icon: STAT_ICONS.overdue, color: 'var(--sb-danger)' },
            { key: 'today', label: 'Due today', value: todayItems.length, Icon: STAT_ICONS.today, color: 'var(--sb-accent)' },
            { key: 'week', label: 'Next 7 days', value: soon.length, Icon: STAT_ICONS.week, color: 'var(--sb-link)' },
            { key: 'done', label: 'Completed', value: completed.length, Icon: STAT_ICONS.done, color: 'var(--sb-success)' },
          ]}
        />
      )}

      {/* A laptop: the to-dos, with what was added lately beside them. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
      <ChipRow className="mb-4">
        {VIEWS.map((v) => (
          <Chip
            key={v.id}
            active={!only && view === v.id}
            onClick={() => {
              setPicked(null)
              setView(v.id)
            }}
          >
            {v.label}
            {counts[v.id] > 0 && <span className="text-[0.75rem] opacity-75">{counts[v.id]}</span>}
          </Chip>
        ))}
      </ChipRow>

      <div className="-mt-2 mb-3 flex items-center justify-end gap-2">
        {desktop && (
          <div className="mr-auto">
            <SpaceFilter tasks={everything} />
          </div>
        )}
        <button
          type="button"
          onClick={() => setPickingSort(true)}
          aria-label="Change the order of to-dos"
          className="pressable flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem] font-medium text-text-muted"
        >
          <ArrowUpDown size={14} strokeWidth={2.2} />
          <span className="text-text-faint">Sort:</span> {SORTS.find((x) => x.id === sortMode)!.label}
        </button>
      </div>
      {pickingSort && (
        <Sheet onClose={() => setPickingSort(false)} title="Sort to-dos by">
          <div className="flex flex-col gap-2">
            {SORTS.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => chooseSort(x.id)}
                aria-pressed={sortMode === x.id}
                className={`pressable flex items-center gap-3 rounded-2xl border px-4 py-3 text-left ${
                  sortMode === x.id ? 'border-accent/40 bg-accent-soft ring-1 ring-accent/40' : 'border-border-strong bg-bg-card'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] font-medium">{x.label}</span>
                  <span className="block text-[0.8125rem] text-text-muted">{x.hint}</span>
                </span>
                {sortMode === x.id && <Check size={18} strokeWidth={2.4} className="flex-shrink-0 text-accent" />}
              </button>
            ))}
          </div>
          <p className="mt-3 text-[0.8125rem] text-text-faint">Overdue to-dos always stay on top, oldest first.</p>
        </Sheet>
      )}

      {!data && (
        <div className="py-8 text-center">
          {error ? (
            <>
              <p className="mb-3 text-[0.9375rem] text-text-muted">
                {offline ? "You're offline, so your list can't load right now." : "Couldn't load your list."}
              </p>
              <Button size="sm" onClick={() => refetch()} disabled={isFetching}>
                {isFetching ? 'Trying…' : 'Try again'}
              </Button>
            </>
          ) : (
            <p className="text-[0.9375rem] text-text-muted">{offline ? "You're offline. Your list will appear when you're back online." : 'Loading…'}</p>
          )}
        </div>
      )}

      {data && only && (
        <div>
          <div className="mb-3 flex items-center justify-between gap-3 px-1">
            <p className="text-[0.875rem] text-text-muted">
              Showing only <span className="font-bold text-text">{ONLY[only].title}</span>
            </p>
            <button type="button" onClick={() => setPicked(null)} className="pressable flex h-8 items-center gap-1 rounded-full border border-border-strong px-3 text-[0.8125rem] font-medium text-text-muted hover:text-text">
              <X size={14} strokeWidth={2.2} /> Show all
            </button>
          </div>
          {ONLY[only].tasks.length === 0 && <p className="rounded-2xl border border-dashed border-border-strong px-6 py-8 text-center text-[0.9375rem] text-text-muted">{ONLY[only].none}</p>}
          <Section title={ONLY[only].title} tasks={ONLY[only].tasks} tone={only === 'overdue' ? 'danger' : undefined} timeline={only === 'overdue' || only === 'today'} {...rowProps} />
        </div>
      )}

      {data && !only && view === 'today' && (
        <div>
          {upNext && (
            <UpNext count={stillOpen.length} overdue={stillOpen.filter((t) => overdueIds.has(t.id)).length} next={upNext} now={now} onOpen={sheet.open} />
          )}
          {!upNext && overdue.length + todayItems.length + important.length === 0 && (
            <Empty title="Nothing on your plate." hint="Say “remind me to…” or “every night…” on Home and it shows up here on its day." />
          )}
          <Section title="Overdue" tasks={overdue} tone="danger" timeline {...rowProps} />
          <Section title="Today" tasks={todayItems} timeline {...rowProps} />
          <Section title="High priority" tasks={important} timeline {...rowProps} />
        </div>
      )}

      {data && !only && view === 'upcoming' && (
        <div>
          {soon.length + later.length === 0 && <Empty title="Nothing coming up." hint="Things with a date, a birthday or a routine show up here before their day." />}
          <Section title="Next 7 days" tasks={soon} {...rowProps} />
          <Section title="Later" tasks={later} {...rowProps} />
        </div>
      )}

      {data && !only && view === 'anytime' && (
        <div>
          <div>
            <QuickAdd listId={null} placeholder="Add a to-do" filterScope="today" />
          </div>
          {anytime.length === 0 && <Empty title="No loose to-dos." hint="Anything you need to do with no date lands here." />}
          <Section title="To-dos" tasks={anytime} {...rowProps} />
          {done.length > 0 && (
            <section className="mb-5">
              <button
                type="button"
                onClick={() => setShowDone((v) => !v)}
                aria-expanded={showDone}
                className="pressable mb-2 flex items-center gap-1.5 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint"
              >
                Completed <span className="font-medium normal-case tracking-normal">· {done.length}</span>
                <ChevronDown size={15} strokeWidth={2.2} className={showDone ? 'rotate-180' : ''} />
              </button>
              {showDone && (
                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                  {done.map((t) => (
                    <ItemRow key={t.id} task={t} compactDate {...rowProps} />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      </div>
      {desktop && data && <TodaySide tasks={everything} onOpenTask={sheet.open} />}
      </div>

      {sheet.active && <ItemSheet task={sheet.active} onClose={sheet.close} />}

      {/* The space chips are the phone's way to narrow the page; a laptop has the "Show" menu instead. */}
      <InitiativeBar counts={openCountsByInitiative(everything)} scope="today" hideChips={desktop} search={<TodayComposer />} />
    </div>
    </DragToSpace>
  )
}
