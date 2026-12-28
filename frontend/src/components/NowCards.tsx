import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AudioLines, Cake, CalendarDays, Check, ChevronRight, Clock, FileClock, Lightbulb, ListTodo } from 'lucide-react'
import { useNow, usePutAway, type NowCard } from '../api/boards'
import { useTasks, useUpdateTaskStatus } from '../api/tasks'
import ItemSheet from './ItemSheet'
import StartMeetingSheet from './meetings/StartMeetingSheet'

const ICON = { todo: ListTodo, old_todo: Lightbulb, note: Lightbulb, person_date: Cake, todo_date: Cake, document: FileClock, meeting: AudioLines, event: CalendarDays }

// Reminders on Home: the few things that need you now, and at most one forgotten one. Each says why it is there; the server picks them
// by rules (now_cards.py). Tapping one opens it.
export default function NowCards({ limit = 5 }: { limit?: number }) {
  const { data } = useNow()
  const { data: taskData } = useTasks('all')
  const navigate = useNavigate()
  const putAway = usePutAway()
  const setStatus = useUpdateTaskStatus()
  const [openId, setOpenId] = useState<number | null>(null)
  const [recording, setRecording] = useState<NowCard | null>(null)
  const [gone, setGone] = useState<string[]>([]) // put away or done a moment ago: off the screen at once
  const tasks = taskData?.tasks ?? []
  const key = (c: NowCard) => `${c.kind}${c.id}`
  const cards = (data?.cards ?? []).filter((c) => !gone.includes(key(c))).slice(0, limit)
  const openTask = tasks.find((t) => t.id === openId)

  function open(c: NowCard) {
    if (c.event) setRecording(c)
    else if (c.meeting_id) navigate(`/meetings/${c.meeting_id}`)
    else if (c.document_id) navigate(`/documents?open=${c.document_id}`)
    else if (c.task_id) setOpenId(c.task_id)
    else if (c.note_id) navigate(`/notes?open=${c.note_id}`)
    else if (c.person_id) navigate(`/people/${c.person_id}`)
  }

  return (
    <section aria-label="Reminders" className="flex flex-col gap-2.5">
      {cards.map((c) => {
        const Icon = ICON[c.kind]
        const task = c.kind === 'todo' || c.kind === 'old_todo' ? tasks.find((t) => t.id === c.task_id) : undefined
        return (
          <article key={key(c)} className="rounded-2xl border border-border bg-bg-card p-3.5 shadow-card">
            <button type="button" onClick={() => open(c)} className="pressable flex w-full items-center gap-3 text-left">
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Icon size={19} strokeWidth={2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[0.9375rem] font-semibold leading-snug">{c.title}</span>
                <span className="mt-0.5 block text-[0.8125rem] leading-snug text-text-muted">{c.why}</span>
              </span>
              <ChevronRight size={17} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
            </button>
            <div className="mt-2.5 flex gap-1.5 pl-[3.25rem]">
              {task && (
                <button
                  type="button"
                  onClick={() => {
                    setGone((g) => [...g, key(c)])
                    setStatus.mutate({ taskId: task.id, status: 'done', repeats: !!task.repeat })
                  }}
                  className="pressable flex h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-[0.8125rem] font-semibold text-accent"
                >
                  <Check size={14} strokeWidth={2.6} /> Done
                </button>
              )}
              {c.event && (
                <button type="button" onClick={() => setRecording(c)} className="pressable flex h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-[0.8125rem] font-semibold text-accent">
                  <AudioLines size={14} strokeWidth={2.4} /> Record it
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setGone((g) => [...g, key(c)])
                  putAway.mutate({ kind: c.kind, id: c.id, action: 'later' })
                }}
                className="pressable flex h-8 items-center gap-1 rounded-full px-3 text-[0.8125rem] font-medium text-text-muted"
              >
                <Clock size={13} strokeWidth={2.2} /> Later
              </button>
              {c.forgotten && (
                <button
                  type="button"
                  onClick={() => {
                    setGone((g) => [...g, key(c)])
                    putAway.mutate({ kind: c.kind, id: c.id, action: 'stop' })
                  }}
                  className="pressable h-8 rounded-full px-2 text-[0.8125rem] font-medium text-text-faint"
                >
                  Stop showing this
                </button>
              )}
            </div>
          </article>
        )
      })}
      <button type="button" onClick={() => navigate('/today')} className="pressable flex items-center justify-center gap-1 self-center px-3 py-1.5 text-[0.875rem] font-medium text-accent">
        All to-dos <ChevronRight size={15} strokeWidth={2.2} />
      </button>
      {recording && <StartMeetingSheet people={recording.event!.people} place={recording.event!.place ?? ''} onClose={() => setRecording(null)} />}
      {openTask && <ItemSheet task={openTask} onClose={() => setOpenId(null)} />}
    </section>
  )
}
