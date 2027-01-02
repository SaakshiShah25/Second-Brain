import type { ReactNode } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useNow } from '../api/boards'
import { useEditTask } from '../api/tasks'
import BackLink from '../components/BackLink'
import Celebrate from '../components/Celebrate'
import DayRows from '../components/DayRows'
import NowCards from '../components/NowCards'
import QuickAdd from '../components/QuickAdd'
import RediscoverRow from '../components/RediscoverRow'
import { toast } from '../components/Toast'
import type { DayThing } from '../lib/calendar'
import { dueChange } from '../lib/dueReminder'
import { todayIso } from '../lib/items'
import { daySentence, until } from '../lib/myToday'
import { useMyToday } from '../lib/useMyToday'

const ELSE = ['document', 'person_date', 'todo_date', 'meeting']

// My today: the day in one sentence, what is next, then everything that needs the person, most pressing first. What can wait (tomorrow,
// papers running out, something to rediscover) is under it, or beside it on a laptop.
export default function MyTodayPage() {
  const d = useMyToday()
  const { data: near } = useNow()
  const edit = useEditTask()
  const shown = new Set([...d.late, ...d.timed, ...d.loose, ...d.important, ...d.tomorrow].map((x) => x.task?.id))
  const soon = (near?.cards ?? []).filter((c) => ELSE.includes(c.kind) && !(c.task_id && shown.has(c.task_id)))
  const free = d.loaded && d.count === 0
  const date = d.now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

  const todosOf = (things: DayThing[]) => things.flatMap((x) => (x.task && !x.later && x.kind !== 'birthday' ? [{ id: x.task.id, done: x.task.status === 'done' }] : []))
  const section = (title: string, things: DayThing[], { showDate = false, action, danger = false, big = false }: { showDate?: boolean; action?: ReactNode; danger?: boolean; big?: boolean } = {}) =>
    things.length > 0 && (
      <section className="mb-6" aria-label={title}>
        <div className="mb-2 flex h-7 items-center justify-between px-1">
          <h2 className={`text-[1.0625rem] font-semibold ${danger ? 'text-danger' : ''}`}>{title}</h2>
          {action}
        </div>
        {!big && <Celebrate items={todosOf(things)} />}
        <DayRows things={things} showDate={showDate} big={big} onTick={d.tick} />
      </section>
    )

  // A repeating one is ticked, not moved: moving it would move every later turn too.
  const movable = d.late.filter((x) => !x.task!.repeat && x.task!.status !== 'done')
  function moveToToday() {
    for (const { task } of movable) edit.mutate({ taskId: task!.id, ...dueChange(task!, { due_date: todayIso(), due_time: null }).fields })
    toast(movable.length === 1 ? 'Moved to today' : `${movable.length} moved to today`)
  }

  return (
    <div>
      <Celebrate items={todosOf([...d.late, ...d.timed, ...d.loose])} />
      <header className="mb-5">
        <BackLink to="/" label="Home" className="lg:hidden" />
        <p className="text-[0.9375rem] font-medium text-accent">{date}</p>
        <h1 className="font-display text-[2rem] leading-[1.15] font-semibold tracking-[-0.03em]">My today</h1>
        {d.loaded && <p className="mt-1.5 text-[1.0625rem] text-text-muted">{daySentence(d)}</p>}
        {d.all > 1 && (
          <div className="mt-3 flex items-center gap-3 text-[0.8125rem] text-text-muted">
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg-hover lg:max-w-72" role="progressbar" aria-label="To-dos done today" aria-valuenow={d.done} aria-valuemin={0} aria-valuemax={d.all}>
              <span className="block h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${(d.done / d.all) * 100}%` }} />
            </span>
            {d.done} of {d.all} done
          </div>
        )}
      </header>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-10">
        <div>
          {d.next && section(d.next.task?.status === 'done' ? 'Next' : `Next, ${until(d.next.time!, d.now)}`, [d.next], { big: true })}
          {free && (
            <div className="mb-6 rounded-2xl bg-bg-elevated px-5 py-8 text-center">
              <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-success text-bg">
                <Check size={22} strokeWidth={2.6} />
              </span>
              <p className="text-[1.0625rem] font-semibold">You’re clear for today</p>
              <p className="mt-0.5 text-[0.9375rem] text-text-muted">Nothing is due and nothing is overdue.</p>
            </div>
          )}
          {section('Overdue', d.late, {
            showDate: true,
            danger: true,
            action: movable.length > 0 && (
              <button type="button" onClick={moveToToday} className="pressable h-9 px-1 text-[0.875rem] font-medium text-accent">
                Move to today
              </button>
            ),
          })}
          {section('Schedule', d.timed.filter((x) => x !== d.next))}
          {section('To do', d.loose)}
          <QuickAdd listId={null} placeholder="Add something for today" due={todayIso()} />
          <div className="h-3" />
          {section('Important', d.important, { showDate: true })}
          {section('Waiting on others', d.waiting, { showDate: true })}
        </div>
        <aside>
          {section('Tomorrow', d.tomorrow.slice(0, 5), {
            action: (
              <Link to="/calendar" className="pressable flex h-9 items-center px-1 text-[0.875rem] font-medium text-accent">
                Calendar
              </Link>
            ),
          })}
          {soon.length > 0 && (
            <section className="mb-6" aria-label="Coming up">
              <h2 className="mb-2 px-1 text-[1.0625rem] font-semibold">Coming up</h2>
              <NowCards cards={soon} />
            </section>
          )}
          <RediscoverRow />
          <Link to="/today" className="pressable mt-4 flex h-12 items-center justify-center gap-1.5 rounded-full border border-border-strong text-[0.9375rem] font-medium">
            All to-dos <ArrowRight size={16} strokeWidth={2} className="text-text-faint" />
          </Link>
        </aside>
      </div>
    </div>
  )
}
