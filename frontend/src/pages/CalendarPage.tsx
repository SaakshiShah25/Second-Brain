import { useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Clock, Plus } from 'lucide-react'
import { useCalendar } from '../api/calendar'
import { useStartGoogle } from '../api/connections'
import { useCreateItem, useTasks } from '../api/tasks'
import Button from '../components/Button'
import DayRows, { thingColor } from '../components/DayRows'
import GoogleIcon from '../components/GoogleIcon'
import { toast } from '../components/Toast'
import { monthDays, thingsOn } from '../lib/calendar'
import { dayAndDate, timeLabel } from '../lib/dates'
import { todayIso } from '../lib/items'
import { isPhoneApp } from '../lib/phoneApp'
import { sayError } from '../lib/plainWords'
import { useKept } from '../lib/useTrail'

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// My calendar: a month, and the day that is picked under it. To-dos with a date, reminders and birthdays are here on their own;
// Google Calendar's events join them once it is connected.
export default function CalendarPage() {
  const today = todayIso()
  const [picked, setPicked] = useKept('day', today)
  const [month, setMonth] = useState(() => ({ y: Number(picked.slice(0, 4)), m: Number(picked.slice(5, 7)) - 1 }))
  const days = monthDays(month.y, month.m)
  const { data: taskData } = useTasks('all')
  const { data: google, isError } = useCalendar(days[0], days[days.length - 1])
  const start = useStartGoogle()
  const tasks = taskData?.tasks ?? []
  const events = google?.events ?? []
  const things = thingsOn(picked, tasks, events)
  const name = new Date(month.y, month.m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

  const show = (iso: string) => {
    setPicked(iso)
    setMonth({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)) - 1 })
  }
  const turn = (by: number) => {
    const d = new Date(month.y, month.m + by, 1)
    const inMonth = today.slice(0, 7) === `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    show(inMonth ? today : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`)
  }
  const arrow = (label: string, Icon: typeof ChevronLeft, by: number) => (
    <button type="button" onClick={() => turn(by)} aria-label={label} className="pressable flex h-11 w-10 items-center justify-center rounded-full text-text-muted">
      <Icon size={22} strokeWidth={2} />
    </button>
  )

  return (
    <div>
      <header className="mb-2 flex h-11 items-center">
        <h1 className="min-w-0 flex-1 truncate text-[1.375rem] font-semibold tracking-[-0.02em]">{name}</h1>
        {picked !== today && (
          <button type="button" onClick={() => show(today)} className="pressable mr-1 h-9 rounded-full bg-accent-soft px-3.5 text-[0.875rem] font-semibold text-accent">
            Today
          </button>
        )}
        {arrow('Month before', ChevronLeft, -1)}
        {arrow('Next month', ChevronRight, 1)}
      </header>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-8">
        <div>
          <div className="mb-1 grid grid-cols-7 text-center text-[0.75rem] font-medium text-text-faint" aria-hidden="true">
            {WEEK.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="mb-5 grid grid-cols-7 gap-y-0.5 lg:gap-1">
            {days.map((iso) => {
              const on = thingsOn(iso, tasks, events)
              const marks = on.filter((t) => t.task?.status !== 'done' && !(t.later && !['weekly', 'monthly', 'yearly'].includes(t.task?.repeat ?? '')))
              const out = Number(iso.slice(5, 7)) - 1 !== month.m
              const isPicked = iso === picked
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => (out ? show(iso) : setPicked(iso))}
                  aria-pressed={isPicked}
                  aria-current={iso === today ? 'date' : undefined}
                  aria-label={`${dayAndDate(iso)}${on.length ? `, ${on.length} ${on.length === 1 ? 'thing' : 'things'}` : ''}`}
                  className={`pressable flex h-12 flex-col items-center gap-1 rounded-xl pt-1 lg:h-24 lg:items-stretch lg:border lg:px-1.5 ${isPicked ? 'lg:border-accent' : 'lg:border-border'} ${out ? 'opacity-40' : ''}`}
                >
                  <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[0.9375rem] tabular-nums lg:h-6 lg:w-6 lg:text-[0.8125rem] ${isPicked ? 'bg-accent font-semibold text-accent-contrast' : iso === today ? 'bg-accent-soft font-semibold text-accent' : ''}`}>
                    {Number(iso.slice(8))}
                  </span>
                  <span className="flex h-1.5 gap-0.5 lg:hidden" aria-hidden="true">
                    {marks.slice(0, 3).map((t) => (
                      <span key={t.key} className="h-1.5 w-1.5 rounded-full" style={{ background: thingColor(t) }} />
                    ))}
                  </span>
                  <span className="hidden min-w-0 flex-col gap-0.5 text-left text-[0.75rem] leading-tight lg:flex" aria-hidden="true">
                    {marks.slice(0, 2).map((t) => (
                      <span key={t.key} className="truncate rounded px-1 py-0.5" style={{ background: `color-mix(in srgb, ${thingColor(t)} 14%, transparent)` }}>
                        {t.title}
                      </span>
                    ))}
                    {marks.length > 2 && <span className="px-1 text-text-faint">{marks.length - 2} more</span>}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <section aria-label={dayAndDate(picked)}>
          <h2 className="mb-2 px-1 text-[1.125rem] font-semibold">{picked === today ? 'Today' : dayAndDate(picked)}</h2>
          {things.length > 0 ? <DayRows things={things} /> : <p className="px-1 text-[0.9375rem] text-text-muted">Nothing on this day.</p>}
          <AddToDay key={picked} day={picked} />
          {(google?.trouble || isError) && <p className="mt-4 px-1 text-[0.8125rem] text-text-muted">{google?.trouble ?? 'Your Google events couldn’t be loaded.'} Your own things are all here.</p>}
          {google?.ready && !google.connected && (
            <div className="mt-5 rounded-2xl bg-bg-elevated p-4">
              <p className="mb-3 text-[0.9375rem]">Bring in your Google Calendar to see its events here too. We only look, and nothing in it is changed.</p>
              <Button disabled={start.isPending} onClick={() => (isPhoneApp() ? toast('Connect Google from the website, on any browser. It works here afterwards.') : start.mutate('calendar'))}>
                <GoogleIcon size={17} /> {start.isPending ? 'Opening Google…' : 'Connect Google Calendar'}
              </Button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

// Plan something on the picked day: what it is and, if it has one, its time. It is a to-do like any other, so with a time it reminds you.
function AddToDay({ day }: { day: string }) {
  const create = useCreateItem()
  const [text, setText] = useState('')
  const [time, setTime] = useState('')
  function add(e: FormEvent) {
    e.preventDefault()
    const description = text.trim()
    if (!description || create.isPending) return
    create.mutate(
      { description, list_id: null, due_date: day, due_time: time || null },
      {
        onSuccess: () => {
          setText('')
          setTime('')
        },
      },
    )
  }
  return (
    <form onSubmit={add} className="mt-3">
      <div className="flex min-h-12 items-center gap-1.5 rounded-2xl border border-border-strong bg-bg-card pr-1.5 pl-3.5 focus-within:border-accent">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add to this day" aria-label="Add to this day" maxLength={300} enterKeyHint="done" className="min-w-0 flex-1 bg-transparent py-2 text-base placeholder:text-text-faint focus:outline-none" />
        <label className={`relative flex h-9 flex-shrink-0 items-center gap-1 rounded-full px-2.5 text-[0.875rem] font-medium focus-within:ring-2 focus-within:ring-accent/40 ${time ? 'bg-accent-soft text-accent' : 'text-text-muted'}`}>
          <Clock size={16} strokeWidth={2} /> {time ? timeLabel(time) : 'Time'}
          <input
            type="time"
            aria-label="Time"
            value={time}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker?.()
              } catch {
                // the browser opens it itself
              }
            }}
            onChange={(e) => setTime(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
        <button type="submit" aria-label="Add" disabled={!text.trim() || create.isPending} className="pressable flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast disabled:opacity-40">
          <Plus size={19} strokeWidth={2.4} />
        </button>
      </div>
      {create.isError && <p className="mt-1.5 px-1 text-[0.8125rem] text-danger">{sayError(create.error, "Couldn't add that - please try again.")}</p>}
    </form>
  )
}
