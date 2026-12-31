import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarCheck, ChevronRight } from 'lucide-react'
import { useNow } from '../api/boards'
import { useCalendar } from '../api/calendar'
import { useTasks } from '../api/tasks'
import { thingsOn, type DayThing } from '../lib/calendar'
import { dayAndDate } from '../lib/dates'
import { byDue, isOverdue, todayIso } from '../lib/items'
import { priorityOf } from '../lib/taskOptions'
import DayRows from './DayRows'
import NowCards from './NowCards'
import QuickAdd from './QuickAdd'
import RediscoverRow from './RediscoverRow'
import Sheet from './Sheet'

const ELSE = ['document', 'person_date', 'todo_date', 'meeting'] as const

function useMyToday() {
  const today = todayIso()
  const { data } = useTasks('all')
  const { data: calendar } = useCalendar(today, today)
  const { data: now } = useNow()
  const open = (data?.tasks ?? []).filter((t) => t.status === 'open')
  const as = (t: (typeof open)[number]): DayThing => ({ key: `t${t.id}`, kind: 'todo', title: t.description, time: null, end: null, task: t })
  const late = open.filter((t) => t.due_date && t.due_date < today && isOverdue(t)).sort(byDue).map(as)
  const day = thingsOn(today, open, calendar?.events ?? [])
  const shown = new Set([...late, ...day].map((x) => x.task?.id))
  const important = open.filter((t) => !t.list_id && priorityOf(t) === 'high' && !shown.has(t.id)).sort(byDue).map(as)
  // Papers about to expire and birthdays coming up. A meeting on the calendar is among the day's own things already.
  const also = (now?.cards ?? []).filter((c) => (ELSE as readonly string[]).includes(c.kind) && !(c.task_id && shown.has(c.task_id)))
  return { late, day, important, also, count: late.length + day.length + important.length, loaded: !!data }
}

// The one button for "what is there today", at the top of Home, and the sheet it opens.
export default function MyToday() {
  const [open, setOpen] = useState(false)
  const mine = useMyToday()
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="pressable flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full bg-accent-soft pr-3 pl-2.5 text-[0.875rem] font-semibold text-accent">
        <CalendarCheck size={17} strokeWidth={2.1} /> My today
        {mine.count > 0 && <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[0.75rem] leading-5 text-accent-contrast tabular-nums">{mine.count}</span>}
      </button>
      {open && <TodaySheet mine={mine} onClose={() => setOpen(false)} />}
    </>
  )
}

function TodaySheet({ mine, onClose }: { mine: ReturnType<typeof useMyToday>; onClose: () => void }) {
  const navigate = useNavigate()
  const part = (title: string, things: DayThing[], showDate = false) =>
    things.length > 0 && (
      <section className="mb-5">
        <h3 className="mb-1.5 px-1 text-[0.875rem] font-semibold text-text-muted">{title}</h3>
        <DayRows things={things} showDate={showDate} />
      </section>
    )
  const go = (label: string, to: string) => (
    <button type="button" onClick={() => navigate(to)} className="pressable flex h-11 flex-1 items-center justify-center gap-1 rounded-full border border-border-strong text-[0.9375rem] font-medium">
      {label} <ChevronRight size={16} strokeWidth={2} className="text-text-faint" />
    </button>
  )
  return (
    <Sheet onClose={onClose} title="My today" tall drawer>
      <p className="-mt-1 mb-4 text-[0.9375rem] text-text-muted">{dayAndDate(todayIso())}</p>
      {mine.loaded && mine.count === 0 && <p className="mb-5 rounded-2xl bg-bg-elevated px-4 py-5 text-center text-[0.9375rem] text-text-muted">Nothing for today.</p>}
      {part('Overdue', mine.late, true)}
      {part('Today', mine.day)}
      {part('Important', mine.important, true)}
      <QuickAdd listId={null} placeholder="Add something for today" due={todayIso()} />
      {mine.also.length > 0 && (
        <section className="mb-3">
          <h3 className="mb-1.5 px-1 text-[0.875rem] font-semibold text-text-muted">Coming up</h3>
          <NowCards cards={mine.also} />
        </section>
      )}
      <RediscoverRow />
      <div className="mt-4 flex gap-2">
        {go('Calendar', '/calendar')}
        {go('All to-dos', '/today')}
      </div>
    </Sheet>
  )
}
