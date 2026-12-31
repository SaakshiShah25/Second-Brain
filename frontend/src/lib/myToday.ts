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

/** The day put together from what is saved and what the calendar says. Rules only, no AI. */
export function myDay(tasks: Task[], events: CalendarEvent[], tomorrowEvents: CalendarEvent[], now = new Date()): MyDay {
  const today = isoLocal(now)
  const open = tasks.filter((t) => t.status === 'open')
  const others = open.filter((t) => t.assignee_name)
  const mine = open.filter((t) => !t.assignee_name)
  const late = mine.filter((t) => t.due_date && t.due_date < today).sort(byDate).map(plain)
  const lateIds = new Set(late.map((x) => x.task!.id))
  const day = thingsOn(today, mine, events).filter((x) => !(x.task && lateIds.has(x.task.id)))
  const shown = new Set([...late, ...day].map((x) => x.task?.id))
  const timed = day.filter((x) => x.time)
  const loose = day.filter((x) => !x.time)
  const important = mine.filter((t) => !t.list_id && t.priority === 'high' && !shown.has(t.id)).sort(byDate).map(plain)
  const waiting = others.filter((t) => t.due_date && t.due_date <= today).sort(byDate).map(plain)
  const tomorrow = thingsOn(isoLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)), mine, tomorrowEvents)
  const over = (x: DayThing) => x.kind === 'event' && !!x.time && (x.end ?? x.time) <= clock(now)
  const done = tasks.filter((t) => t.status === 'done' && t.due_date === today && !t.assignee_name).length
  const left = day.filter((x) => x.kind === 'todo' && !x.later).length
  return {
    late, timed, loose, important, waiting, tomorrow, done, all: done + left,
    next: timed.find((x) => x.time! > clock(now)) ?? null,
    count: late.length + day.filter((x) => !over(x)).length + important.length,
  }
}

const some = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : [])

/** The day in one sentence. */
export function daySentence(d: MyDay): string {
  const day = [...d.timed, ...d.loose]
  const of = (...kinds: DayThing['kind'][]) => day.filter((x) => kinds.includes(x.kind)).length
  const parts = [...some(of('todo', 'reminder'), 'to-do'), ...some(of('event'), 'event'), ...some(of('birthday'), 'birthday')]
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  const first = list ? `${list} today` : d.done ? 'Everything for today is done' : 'Nothing planned for today'
  return `${first}${d.late.length ? `, and ${d.late.length} overdue` : ''}.`
}

/** "in 25 min", "in 2 h". */
export function until(time: string, now = new Date()): string {
  const [h, m] = time.split(':').map(Number)
  const minutes = h * 60 + m - now.getHours() * 60 - now.getMinutes()
  if (minutes < 1) return 'now'
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.floor(minutes / 60)} h${minutes % 60 >= 5 ? ` ${minutes % 60} min` : ''}`
}
