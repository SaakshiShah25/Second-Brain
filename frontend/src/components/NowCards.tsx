import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AudioLines, Cake, CalendarDays, Clock, FileClock, Lightbulb, ListTodo } from 'lucide-react'
import { usePutAway, type NowCard } from '../api/boards'
import { useTasks, useUpdateTaskStatus } from '../api/tasks'
import ItemSheet from './ItemSheet'
import StartMeetingSheet from './meetings/StartMeetingSheet'

const ICON = { todo: ListTodo, old_todo: Lightbulb, note: Lightbulb, person_date: Cake, todo_date: Cake, document: FileClock, meeting: AudioLines, event: CalendarDays }

// Cards about what is coming up, each with why it is here: open it, or put it off. The server picks them by rules (now_cards.py).
export default function NowCards({ cards: given }: { cards: NowCard[] }) {
  const { data: taskData } = useTasks('all')
  const navigate = useNavigate()
  const putAway = usePutAway()
  const setStatus = useUpdateTaskStatus()
  const [openId, setOpenId] = useState<number | null>(null)
  const [recording, setRecording] = useState<NowCard | null>(null)
  const [gone, setGone] = useState<string[]>([]) // put away or done a moment ago: off the screen at once
  const tasks = taskData?.tasks ?? []
  const key = (c: NowCard) => `${c.kind}${c.id}`
  const cards = given.filter((c) => !gone.includes(key(c)))
  const openTask = tasks.find((t) => t.id === openId)

  function open(c: NowCard) {
    if (c.event) setRecording(c)
    else if (c.meeting_id) navigate(`/meetings/${c.meeting_id}`)
    else if (c.document_id) navigate(`/documents?open=${c.document_id}`)
    else if (c.task_id) setOpenId(c.task_id)
    else if (c.note_id) navigate(`/note/${c.note_id}`)
    else if (c.person_id) navigate(`/people/${c.person_id}`)
  }

  return (
    <section aria-label="Coming up">
      {cards.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
          {cards.map((c) => {
            const Icon = ICON[c.kind]
            const task = c.kind === 'todo' ? tasks.find((t) => t.id === c.task_id) : undefined
            return (
              <li key={key(c)} className="flex items-center">
                {task ? (
                  <button
                    type="button"
                    aria-label={`Mark ${c.title} done`}
                    onClick={() => {
                      setGone((g) => [...g, key(c)])
                      setStatus.mutate({ taskId: task.id, status: 'done', repeats: !!task.repeat })
                    }}
                    className="pressable flex h-14 w-12 flex-shrink-0 items-center justify-center"
                  >
                    <span className="h-[1.375rem] w-[1.375rem] rounded-full border-2 border-text-faint" />
                  </button>
                ) : (
                  <span aria-hidden="true" className="flex h-14 w-12 flex-shrink-0 items-center justify-center text-accent">
                    <Icon size={19} strokeWidth={2} />
                  </span>
                )}
                <button type="button" onClick={() => open(c)} className="pressable min-w-0 flex-1 py-2.5 text-left">
                  <span className="block truncate text-[0.9375rem] font-medium">{c.title}</span>
                  <span className="block truncate text-[0.8125rem] text-text-muted">{c.why}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Show ${c.title} later`}
                  onClick={() => {
                    setGone((g) => [...g, key(c)])
                    putAway.mutate({ kind: c.kind, id: c.id, action: 'later' })
                  }}
                  className="pressable flex h-14 w-12 flex-shrink-0 items-center justify-center text-text-faint"
                >
                  <Clock size={17} strokeWidth={2} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {recording && <StartMeetingSheet people={recording.event!.people} place={recording.event!.place ?? ''} onClose={() => setRecording(null)} />}
      {openTask && <ItemSheet task={openTask} onClose={() => setOpenId(null)} />}
    </section>
  )
}
