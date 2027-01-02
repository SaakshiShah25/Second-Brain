import { useState } from 'react'
import { AudioLines, CalendarDays, Check, MapPin, UsersRound } from 'lucide-react'
import { useTasks, useUpdateTaskStatus } from '../api/tasks'
import type { Task } from '../api/types'
import type { DayThing } from '../lib/calendar'
import { dayAndDate, friendlyDate, timeLabel } from '../lib/dates'
import { isOverdue, repeatLabel } from '../lib/items'
import { hue, KINDS } from '../lib/kinds'
import { canRecordMeetings } from '../lib/meetingRecorder'
import Button from './Button'
import IconTile from './IconTile'
import ItemSheet from './ItemSheet'
import { linkFacts } from './LinkCard'
import LinkChip from './LinkChip'
import StartMeetingSheet from './meetings/StartMeetingSheet'
import Sheet from './Sheet'

const KIND = { event: KINDS.calendar, birthday: KINDS.birthday, todo: KINDS.todo, reminder: KINDS.reminder }
export const thingColor = (t: DayThing) => hue(KIND[t.kind].color)

// A day's things as rows: the time on the left, so the day reads down the page. A to-do is ticked here; anything opens with a tap.
// `big`: the one thing coming next, in its own colour.
// `onTick`: the page keeps what is ticked in its place (My today); without it the to-do is simply marked.
export default function DayRows({ things, showDate = false, big = false, onTick }: { things: DayThing[]; showDate?: boolean; big?: boolean; onTick?: (task: Task) => void }) {
  const { data } = useTasks('all')
  const setStatus = useUpdateTaskStatus()
  const [taskId, setTaskId] = useState<number | null>(null)
  const [event, setEvent] = useState<DayThing['event'] | null>(null)
  const [recording, setRecording] = useState<DayThing['event'] | null>(null)
  const task = data?.tasks.find((t) => t.id === taskId)
  return (
    <>
      <ul className={big ? 'overflow-hidden rounded-2xl py-1.5' : 'divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card'} style={big && things[0] ? { background: `color-mix(in srgb, ${thingColor(things[0])} 10%, var(--sb-bg-card))` } : undefined}>
        {things.map((t) => {
          const done = t.task?.status === 'done'
          const late = !!t.task && !done && !t.later && isOverdue(t.task)
          const under = done && onTick ? ['Completed'] : [
            showDate && t.task?.due_date ? `Due ${friendlyDate(t.task.due_date).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}` : '',
            t.kind === 'reminder' ? 'Reminder' : '',
            t.end ? `Until ${timeLabel(t.end)}` : '',
            t.event?.with.length ? `with ${t.event.with.slice(0, 3).join(', ')}` : '',
            t.event?.place ?? '',
            t.kind !== 'birthday' ? repeatLabel(t.task?.repeat) : '',
            t.task?.assignee_name ? `Owner: ${t.task.assignee_name}` : '',
          ].filter(Boolean)
          return (
            <li key={t.key} className="flex items-center">
              {t.task && !t.later && t.kind !== 'birthday' ? (
                <button
                  type="button"
                  aria-label={done ? `Reopen ${t.title}` : `Mark ${t.title} done`}
                  disabled={done && !!t.task.repeat} // it has moved on to its next date
                  onClick={() => (onTick ? onTick(t.task!) : setStatus.mutate({ taskId: t.task!.id, status: done ? 'open' : 'done', repeats: !!t.task!.repeat }))}
                  className="pressable flex h-13 w-12 flex-shrink-0 items-center justify-center self-start"
                >
                  <span className={`flex h-[1.375rem] w-[1.375rem] items-center justify-center rounded-full border-2 transition-colors ${done ? 'border-success bg-success text-white' : 'border-text-faint'}`}>{done && <Check size={13} strokeWidth={3} />}</span>
                </button>
              ) : (
                <span className="flex h-13 w-12 flex-shrink-0 items-center justify-center self-start">
                  <IconTile icon={KIND[t.kind].icon} color={thingColor(t)} size="xs" />
                </span>
              )}
              <div className="min-w-0 flex-1">
              <button type="button" onClick={() => (t.task ? setTaskId(t.task.id) : setEvent(t.event))} className="pressable flex min-h-13 w-full items-center gap-3 py-2 pr-4 text-left">
                <span className="min-w-0 flex-1">
                  <span className={`line-clamp-2 leading-snug ${big ? 'text-[1.125rem] font-semibold' : 'text-[0.9375rem] font-medium'} ${done ? 'text-text-faint line-through' : ''}`}>{t.title}</span>
                  {under.length > 0 && <span className={`block truncate text-[0.8125rem] ${done && onTick ? 'font-medium text-success' : late && showDate ? 'text-danger' : 'text-text-muted'}`}>{under.join(' · ')}</span>}
                </span>
                {t.time && t.time !== '00:00' && <span className={`flex-shrink-0 tabular-nums ${big ? 'text-[1rem] font-semibold' : 'text-[0.8125rem] font-medium'} ${late ? 'text-danger' : big ? '' : 'text-text-muted'}`}>{timeLabel(t.time)}</span>}
              </button>
              {t.task?.link && !done && <LinkChip url={t.task.link.url} label={linkFacts(t.task.link)} className="mb-2.5" />}
              </div>
            </li>
          )
        })}
      </ul>
      {task && <ItemSheet task={task} onClose={() => setTaskId(null)} />}
      {event && (
        <Sheet onClose={() => setEvent(null)} title={event.title}>
          <ul className="mb-4 flex flex-col gap-2.5 text-[0.9375rem]">
            <li className="flex items-center gap-3">
              <CalendarDays size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
              {dayAndDate(event.start.slice(0, 10))}
              {event.all_day ? (event.end !== event.start ? ` to ${dayAndDate(event.end)}` : '') : `, ${timeLabel(event.start.slice(11, 16))} to ${timeLabel(event.end.slice(11, 16))}`}
            </li>
            {event.place && (
              <li className="flex items-center gap-3">
                <MapPin size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint" /> {event.place}
              </li>
            )}
            {event.with.length > 0 && (
              <li className="flex items-center gap-3">
                <UsersRound size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint" /> {event.with.join(', ')}
              </li>
            )}
          </ul>
          {!event.all_day && canRecordMeetings() && (
            <Button
              variant="primary"
              block
              onClick={() => {
                setRecording(event)
                setEvent(null)
              }}
            >
              <AudioLines size={18} strokeWidth={2} /> Record this meeting
            </Button>
          )}
          <p className="mt-3 text-center text-[0.8125rem] text-text-faint">From your Google Calendar. Change it there.</p>
        </Sheet>
      )}
      {recording && <StartMeetingSheet people={recording.with.map((name) => ({ id: null, name }))} place={recording.place ?? ''} onClose={() => setRecording(null)} />}
    </>
  )
}
