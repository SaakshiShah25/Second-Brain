import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useNavigationType } from 'react-router-dom'
import { ArrowUpDown, Check, CheckCircle2, ChevronDown, Search, X } from 'lucide-react'
import { useInitiatives } from '../api/initiatives'
import { useDeleteItem, useTasks, useUpdateTaskStatus } from '../api/tasks'
import type { Task } from '../api/types'
import Button from '../components/Button'
import Chip, { ChipRow } from '../components/Chip'
import DragToSpace, { Draggable } from '../components/DragToSpace'
import InitiativeBar from '../components/InitiativeBar'
import Celebrate from '../components/Celebrate'
import { useSeenOpen } from '../lib/useSeenOpen'
import ItemRow from '../components/ItemRow'
import ItemSheet from '../components/ItemSheet'
import PageHeader from '../components/PageHeader'
import GivenToYou from '../components/sharing/GivenToYou'
import TodayIs from '../components/TodayIs'
import TodayComposer from '../components/TodayComposer'
import Sheet from '../components/Sheet'
import { useConnection } from '../lib/connection'
import { matchesAll, rank, tokens } from '../lib/search'
import { isoLocal } from '../lib/dates'
import { matchesInitiative, setTodayFilter, useInitiativeFilter } from '../lib/initiativeFilter'
import { byDue, isOverdue, openCountsByInitiative, todayIso } from '../lib/items'
import { PRIORITY_RANK, priorityOf, taskInitiativeId } from '../lib/taskOptions'
import { useOpenItem } from '../lib/useOpenItem'
import { STAT_ICONS, SpaceFilter, StatCards, TodaySide, type StatKey } from '../components/TodayOverview'
import { useIsDesktop } from '../lib/useIsDesktop'
import { byTimeToday } from '../lib/timeline'
import { isSavedLink } from '../lib/taskLink'
import { placeOf } from '../lib/useOpenSpace'

const UPCOMING_DAYS = 7
type View = 'today' | 'upcoming' | 'anytime' | 'all'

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

// The to-dos that were just added: their rows glow for a moment (see TodayComposer's "Added" strip).
const FlashContext = createContext<Set<number>>(new Set())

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
  const flash = useContext(FlashContext)
  if (tasks.length === 0) return null
  const left = tasks.filter((t) => t.status === 'open').length
  return (
    <section className="mb-5" aria-label={title}>
      <h3
        className={`mb-2 px-1 text-[0.875rem] font-semibold ${tone === 'danger' ? 'text-danger' : 'text-text-muted'}`}
      >
        {title}
        <span className="font-medium normal-case tracking-normal opacity-80"> · {left || 'done'}</span>
      </h3>
      <Celebrate items={tasks.map((t) => ({ id: t.id, done: t.status === 'done' }))} />
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
        {tasks.map((t) => (
          <Draggable key={t.id} task={t} flash={flash.has(t.id)}>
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
  // Opening the page shows every to-do from every space. Going back to it (from a note, say) or reloading keeps the tab and
  // the space you had chosen.
  const comingBack = useNavigationType() === 'POP'
  useLayoutEffect(() => {
    if (!comingBack) setTodayFilter(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [view, setView] = useState<View>(() => {
    try {
      const saved = comingBack ? sessionStorage.getItem('confia.todayView') : null
      return saved === 'today' || saved === 'upcoming' || saved === 'anytime' ? saved : 'all'
    } catch {
      return 'all'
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
  const { data: initiatives } = useInitiatives()
  // Just-added to-dos glow for a moment; "Show" takes you to them (the All view always lists every open to-do).
  const [flashIds, setFlashIds] = useState<Set<number>>(new Set())
  useEffect(() => {
    if (flashIds.size === 0) return
    const timer = window.setTimeout(() => setFlashIds(new Set()), 3000)
    return () => window.clearTimeout(timer)
  }, [flashIds])
  function showAdded(ids: number[]) {
    const first = everything.find((t) => ids.includes(t.id))
    setPicked(null)
    setQuery('')
    setView('all')
    // A space chosen below that doesn't hold it would hide it.
    if (first && !matchesInitiative(initiativeFilter, taskInitiativeId(first))) setTodayFilter(null)
    setFlashIds(new Set(ids))
    window.setTimeout(() => document.querySelector(`[data-task-id="${ids[0]}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150)
  }
  // To-dos you just ticked stay where they were, struck through, until you swipe them away (or leave the page).
  const justDone = useSeenOpen(everything.map((t) => ({ id: t.id, open: t.status === 'open' })))
  // The search box finds a to-do by its words, its notes, its list or its space - across every space and every date.
  const [query, setQuery] = useState('')
  const words = tokens(query)
  const spaceName = (id: number | null) => (id ? initiatives?.find((i) => i.id === id)?.name : 'Others')
  const results = words.length
    ? everything
        .filter((t) => matchesAll(words, [t.description, t.detail, t.item_list?.name, spaceName(taskInitiativeId(t))]))
        .sort((a, b) => Number(a.status === 'done' && !justDone.has(a.id)) - Number(b.status === 'done' && !justDone.has(b.id)) || rank(words, b.description) - rank(words, a.description))
    : []
  const searching = words.length > 0
  const [initiativeFilter] = useInitiativeFilter('today')
  // Picking a space shows everything pending in it (the All tab). Left on Today it could look as if the space has nothing
  // to do, when it only has nothing due today.
  const lastFilter = useRef(initiativeFilter)
  useEffect(() => {
    if (initiativeFilter !== lastFilter.current && initiativeFilter !== null) setView('all')
    lastFilter.current = initiativeFilter
  }, [initiativeFilter])
  const all = everything.filter((t) => matchesInitiative(initiativeFilter, taskInitiativeId(t)))
  // An item opened from a link (a chat reply, an answer's source) opens whatever view it is in.
  // Closing it then shows where it is among the others: scrolled to, and glowing for a moment.
  const sheet = useOpenItem(everything, (task, arrived) => {
    if (arrived) return land(task)
    // Opened here: the page hasn't moved, unless what was changed in the sheet took the to-do out of sight.
    window.setTimeout(() => {
      const row = document.querySelector(`[data-task-id="${task.id}"]`)?.getBoundingClientRect()
      if (row && (row.bottom < 60 || row.top > window.innerHeight - 160)) land(task)
    }, 150)
  })
  function land(task: Task) {
    if (task.status === 'done' && !justDone.has(task.id)) setShowDone(true)
    showAdded([task.id])
  }
  // A list entry or a saved link isn't on this page: it is shown where it lives.
  const navigate = useNavigate()
  const elsewhere = sheet.arrived && sheet.active && (sheet.active.list_id || isSavedLink(sheet.active)) ? placeOf(sheet.active) : null
  useEffect(() => {
    if (elsewhere) navigate(elsewhere, { replace: true })
  }, [elsewhere, navigate])

  const today = todayIso()
  const horizon = (() => {
    const d = new Date()
    d.setDate(d.getDate() + UPCOMING_DAYS)
    return isoLocal(d)
  })()
  const stillOpen = all.filter((t) => t.status === 'open' || (t.status === 'done' && justDone.has(t.id)))
  // Given to someone else in a shared space: theirs to do, so it is only in the All view (marked "Owner: Rohan").
  const open = stillOpen.filter((t) => !t.assignee)
  // A yearly birthday or anniversary on a list stays on its list until it is close - months ahead it is only noise here.
  const farKeyDate = (t: Task) => t.repeat === 'yearly' && !!t.list_id && !!t.due_date && t.due_date > horizon
  const dated = open.filter((t) => t.due_date && !farKeyDate(t)).sort(cmp)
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
  // Each to-do is counted under one tab only: whatever Today already shows (overdue, due or reminded today, high priority)
  // is left out of Upcoming and Anytime, so Today + Upcoming + Anytime adds up to All.
  const onToday = new Set([...overdue, ...todayItems, ...important].map((t) => t.id))
  const upcomingSoon = soon.filter((t) => !onToday.has(t.id))
  const upcomingLater = later.filter((t) => !onToday.has(t.id))
  const looseTodos = anytime.filter((t) => !onToday.has(t.id))
  const done = all.filter((t) => t.status === 'done' && !t.list_id && !justDone.has(t.id)).sort((a, b) => b.id - a.id).slice(0, 30)
  // Every open to-do (not a movie or book on a list), a block per space - the whole picture, or one space's when the
  // chips pick one. Spaces in your own order, Others last.
  const everyOpen = stillOpen.filter((t) => !t.list_id)
  const spaceBlocks = (() => {
    const byId = new Map<number, Task[]>()
    for (const t of everyOpen.sort(cmp)) {
      const id = taskInitiativeId(t) ?? 0
      ;(byId.get(id) ?? byId.set(id, []).get(id)!).push(t)
    }
    const named = (initiatives ?? []).filter((i) => byId.has(i.id)).map((i) => ({ key: String(i.id), title: i.name, tasks: byId.get(i.id)! }))
    return byId.has(0) ? [...named, { key: 'others', title: 'Others', tasks: byId.get(0)! }] : named
  })()
  const only = desktop ? picked : null // a phone has no summary row, so nothing can be picked there
  const completed = all.filter((t) => t.status === 'done' && !t.list_id).sort((a, b) => b.id - a.id)
  const ONLY: Record<StatKey, { title: string; tasks: Task[]; none: string }> = {
    overdue: { title: 'Overdue', tasks: overdue, none: 'Nothing is overdue.' },
    today: { title: 'Due today', tasks: todayItems, none: 'Nothing is due today.' },
    week: { title: 'Next 7 days', tasks: soon, none: 'Nothing is due in the next 7 days.' },
    done: { title: 'Completed', tasks: completed, none: 'Nothing completed yet.' },
  }
  const rowProps = {
    onToggle: (t: Task) => {
      const finishing = t.status !== 'done'
      updateStatus.mutate({ taskId: t.id, status: finishing ? 'done' : 'open', repeats: !!t.repeat })
    },
    onOpen: sheet.open,
    onSwipeRemove: (t: Task) => deleteItem.mutate(t.id),
  }
  // Finished to-dos, tucked away until asked for (Anytime and All).
  const completedBlock = done.length > 0 && (
    <section className="mb-5">
      <button
        type="button"
        onClick={() => setShowDone((v) => !v)}
        aria-expanded={showDone}
        className="pressable mb-2 flex items-center gap-1.5 px-1 text-[0.875rem] font-semibold text-text-muted"
      >
        Completed <span className="font-medium normal-case tracking-normal">· {done.length}</span>
        <ChevronDown size={15} strokeWidth={2.2} className={showDone ? 'rotate-180' : ''} />
      </button>
      {showDone && (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
          {done.map((t) => (
            <div key={t.id} data-task-id={t.id} className={flashIds.has(t.id) ? 'row-flash' : undefined}>
              <ItemRow task={t} compactDate {...rowProps} />
            </div>
          ))}
        </div>
      )}
    </section>
  )
  // The numbers count what is still open. A to-do you have just ticked stays in its row (struck through) until you leave, but it is
  // no longer waiting for you - so it drops out of every count here at once (the tabs and the summary cards).
  const waiting = (list: Task[]) => list.filter((t) => t.status === 'open').length
  const counts: Record<View, number> = {
    today: waiting(overdue) + waiting(todayItems) + waiting(important),
    upcoming: waiting(upcomingSoon) + waiting(upcomingLater),
    anytime: waiting(looseTodos),
    all: waiting(everyOpen),
  }
  const VIEWS: { id: View; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'anytime', label: 'Anytime' },
    { id: 'all', label: 'All' },
  ]

  return (
    <FlashContext.Provider value={flashIds}>
    <DragToSpace tasks={everything}>
    <div className="flex flex-1 flex-col">
      <PageHeader backTo="/" backLabel="Home" title="My to-dos" subtitle={<TodayIs />} />

      {desktop && data && (
        <StatCards
          selected={only}
          onSelect={setPicked}
          stats={[
            { key: 'overdue', label: 'Overdue', value: waiting(overdue), Icon: STAT_ICONS.overdue, color: 'var(--sb-danger)' },
            { key: 'today', label: 'Due today', value: waiting(todayItems), Icon: STAT_ICONS.today, color: 'var(--sb-accent)' },
            { key: 'week', label: 'Next 7 days', value: waiting(soon), Icon: STAT_ICONS.week, color: 'var(--sb-link)' },
            { key: 'done', label: 'Completed', value: completed.length, Icon: STAT_ICONS.done, color: 'var(--sb-success)' },
          ]}
        />
      )}

      {/* A laptop: the to-dos, with what was added lately beside them. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
      {/* Always there, above the list it searches: every to-do of every space and date, done ones too. */}
      <div className="mb-4 flex h-12 items-center rounded-2xl border border-border-strong bg-bg-card focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
        <Search size={19} strokeWidth={2.3} className="ml-4 flex-shrink-0 text-accent" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          enterKeyHint="search"
          placeholder="Search all your to-dos"
          aria-label="Search all your to-dos"
          className="h-full min-w-0 flex-1 appearance-none bg-transparent px-3 text-base text-text placeholder:text-text-muted focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Clear the search" className="pressable mr-1 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-text-muted">
            <X size={18} strokeWidth={2.2} />
          </button>
        )}
      </div>
      {searching && data && (
        <div>
          <Section title="Results" tasks={results} {...rowProps} />
          {results.length === 0 && (
            <p className="rounded-2xl border border-dashed border-border-strong px-6 py-8 text-center text-[0.9375rem] text-text-muted">Nothing matches “{query.trim()}”.</p>
          )}
        </div>
      )}
      <ChipRow className={`mb-4 !gap-1.5 ${searching ? 'hidden' : ''}`}>
        {VIEWS.map((v) => (
          <Chip
            key={v.id}
            // Four views have to fit a phone's width without scrolling.
            className="!min-w-0 !px-3"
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

      {(view === 'today' || view === 'all') && !only && !searching && <GivenToYou />}
      <div className={`-mt-2 mb-3 flex items-center justify-end gap-2 ${searching ? 'hidden' : ''}`}>
        {desktop && (
          <div className="mr-auto">
            <SpaceFilter tasks={everything} />
          </div>
        )}
        <button
          type="button"
          onClick={() => setPickingSort(true)}
          aria-label="Change the order of to-dos"
          className="pressable -mr-2.5 flex h-9 items-center gap-1.5 rounded-full px-3 text-[0.9375rem] font-medium leading-none text-text-muted"
        >
          <ArrowUpDown size={16} strokeWidth={2.2} />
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

      {data && !searching && only && (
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

      {data && !searching && !only && view === 'today' && (
        <div>
          {overdue.length + todayItems.length + important.length === 0 && (
            <Empty title="Nothing on your plate." hint="Say “remind me to…” or “every night…” on Home and it shows up here on its day." />
          )}
          <Section title="Overdue" tasks={overdue} tone="danger" timeline {...rowProps} />
          <Section title="Today" tasks={todayItems} timeline {...rowProps} />
          <Section title="High priority" tasks={important} timeline {...rowProps} />
        </div>
      )}

      {data && !searching && !only && view === 'upcoming' && (
        <div>
          {upcomingSoon.length + upcomingLater.length === 0 && <Empty title="Nothing coming up." hint="Things with a date, a birthday or a routine show up here before their day." />}
          <Section title="Next 7 days" tasks={upcomingSoon} {...rowProps} />
          <Section title="Later" tasks={upcomingLater} {...rowProps} />
        </div>
      )}

      {data && !searching && !only && view === 'anytime' && (
        <div>
          {looseTodos.length === 0 && <Empty title="No loose to-dos." hint="Anything you need to do with no date lands here." />}
          <Section title="To-dos" tasks={looseTodos} {...rowProps} />
          {completedBlock}
        </div>
      )}

      {data && !searching && !only && view === 'all' && (
        <div>
          {everyOpen.length === 0 && <Empty title="No open to-dos." hint="Add one in the box below, or say it on Home." />}
          {spaceBlocks.map((g) => (
            <Section key={g.key} title={g.title} tasks={g.tasks} {...rowProps} />
          ))}
          {completedBlock}
        </div>
      )}

      </div>
      {desktop && data && <TodaySide tasks={everything} onOpenTask={sheet.open} />}
      </div>

      {sheet.active && !elsewhere && <ItemSheet task={sheet.active} onClose={sheet.close} />}

      {/* The space chips are the phone's way to narrow the page; a laptop has the "Show" menu instead. */}
      <InitiativeBar counts={openCountsByInitiative(everything)} scope="today" hideChips={desktop} tight search={<TodayComposer onAdded={(ids) => setFlashIds(new Set(ids))} onShow={showAdded} />} />
    </div>
    </DragToSpace>
    </FlashContext.Provider>
  )
}
