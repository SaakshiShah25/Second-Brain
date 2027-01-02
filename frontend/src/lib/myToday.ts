import type { Task } from '../api/types'
import { thingsOn, type CalendarEvent, type DayThing } from './calendar.ts'
import { isoLocal } from './dates.ts'

export interface MyDay {
  late: DayThing[]
  timed: DayThing[] // by the clock
  loose: DayThing[] // today, at no particular time
  important: DayThing[]
  waiting: DayThing[] // given to somebody else, due by today
  tomorrow: DayThing[]
  next: DayThing | null // the first timed thing still to come
  done: number // of today's own to-dos
  all: number
  count: number // what still needs the person
}

const clock = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const plain = (t: Task): DayThing => ({ key: `t${t.id}`, kind: 'todo', title: t.description, time: null, end: null, task: t })
const byDate = (a: Task, b: Task) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.id - b.id

/** The day put together from what is saved and what the calendar says. Rules only, no AI.
 *  `ticked`: what was ticked while looking, as it was just before. It keeps its place, marked done, and is counted nowhere. */
export function myDay(saved: Task[], events: CalendarEvent[], tomorrowEvents: CalendarEvent[], now = new Date(), ticked: ReadonlyMap<number, Task> = new Map()): MyDay {
  const today = isoLocal(now)
  const tasks = saved.map((t) => ticked.get(t.id) ?? t)
  const mark = (x: DayThing): DayThing => (x.task && ticked.has(x.task.id) ? { ...x, task: { ...x.task, status: 'done' } } : x)
  const waits = (x: DayThing) => x.task?.status !== 'done'
  const open = tasks.filter((t) => t.status === 'open')
  const others = open.filter((t) => t.assignee_name)
  const mine = open.filter((t) => !t.assignee_name)
  const late = mine.filter((t) => t.due_date && t.due_date < today).sort(byDate).map(plain).map(mark)
  const lateIds = new Set(late.map((x) => x.task!.id))
  const day = thingsOn(today, mine, events).filter((x) => !(x.task && lateIds.has(x.task.id))).map(mark)
  const shown = new Set([...late, ...day].map((x) => x.task?.id))
  const timed = day.filter((x) => x.time)
  const loose = day.filter((x) => !x.time)
  const important = mine.filter((t) => !t.list_id && t.priority === 'high' && !shown.has(t.id)).sort(byDate).map(plain).map(mark)
  const waiting = others.filter((t) => t.due_date && t.due_date <= today).sort(byDate).map(plain).map(mark)
  // One that repeats every day and was ticked today is still to do tomorrow.
  const nextDay = isoLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const tickedThen = (t?: Task) => !!t && ticked.has(t.id) && (!t.repeat || ticked.get(t.id)!.due_date === nextDay)
  const ahead = saved.map((t) => (tickedThen(t) ? ticked.get(t.id)! : t)).filter((t) => t.status === 'open' && !t.assignee_name)
  const tomorrow = thingsOn(nextDay, ahead, tomorrowEvents).map((x) => (tickedThen(x.task) ? mark(x) : x))
  const over = (x: DayThing) => x.kind === 'event' && !!x.time && (x.end ?? x.time) <= clock(now)
  const todos = day.filter((x) => x.kind === 'todo' && !x.later)
  const left = todos.filter(waits).length
  const done = tasks.filter((t) => t.status === 'done' && t.due_date === today && !t.assignee_name).length + todos.length - left
  return {
    late, timed, loose, important, waiting, tomorrow, done, all: done + left,
    next: timed.find((x) => x.time! > clock(now)) ?? null,
    count: [...late, ...day.filter((x) => !over(x)), ...important].filter(waits).length,
  }
}

const some = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : [])

/** The day in one sentence. */
export function daySentence(d: MyDay): string {
  const day = [...d.timed, ...d.loose].filter((x) => x.task?.status !== 'done')
  const late = d.late.filter((x) => x.task?.status !== 'done').length
  const of = (...kinds: DayThing['kind'][]) => day.filter((x) => kinds.includes(x.kind)).length
  const parts = [...some(of('todo', 'reminder'), 'to-do'), ...some(of('event'), 'event'), ...some(of('birthday'), 'birthday')]
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  const first = list ? `${list} today` : d.done ? 'Everything for today is done' : 'Nothing planned for today'
  return `${first}${late ? `, and ${late} overdue` : ''}.`
}

/** "in 25 min", "in 2 h". */
export function until(time: string, now = new Date()): string {
  const [h, m] = time.split(':').map(Number)
  const minutes = h * 60 + m - now.getHours() * 60 - now.getMinutes()
  if (minutes < 1) return 'now'
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.floor(minutes / 60)} h${minutes % 60 >= 5 ? ` ${minutes % 60} min` : ''}`
}
