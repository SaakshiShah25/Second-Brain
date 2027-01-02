import { Bell, CalendarDays, Flag, Repeat as RepeatIcon, TriangleAlert } from 'lucide-react'
import type { CreatedItem, Task } from '../api/types'
import { datedLabel, timeLabel } from '../lib/dates'
import { reminderShort } from '../lib/dueReminder'
import { isOverdue, repeatLabel } from '../lib/items'

// The quiet line under a to-do: high priority, when it is due, and its reminder. The bell alone means it rings at the due time; with a
// time beside it, it rings then.
export default function WhenLine({ item, className = '' }: { item: Task | CreatedItem; className?: string }) {
  const overdue = isOverdue({ status: 'open', ...item } as Task)
  const reminder = reminderShort(item)
  const high = item.priority === 'high'
  if (!item.due_date && reminder === null && !high && !item.repeat) return null
  const bit = 'flex items-center gap-1 whitespace-nowrap'
  return (
    <span className={`flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[0.8125rem] leading-snug text-text-muted ${className}`}>
      {high && (
        <span className={`${bit} font-medium`} style={{ color: 'var(--sb-prio-high)' }}>
          <Flag size={12} strokeWidth={2.4} fill="currentColor" /> High
        </span>
      )}
      {item.due_date && (
        <span className={`${bit} ${overdue ? 'font-medium text-danger' : ''}`}>
          {overdue ? <TriangleAlert size={12} strokeWidth={2.2} /> : <CalendarDays size={12} strokeWidth={2.2} />}
          <span className="sr-only">Due</span>
          {[datedLabel(item.due_date), timeLabel(item.due_time)].filter(Boolean).join(', ')}
        </span>
      )}
      {reminder !== null && (
        <span className={bit}>
          <Bell size={12} strokeWidth={2.2} fill="currentColor" className="text-accent" />
          {reminder || <span className="sr-only">Reminds you then</span>}
        </span>
      )}
      {item.repeat && (
        <span className={bit}>
          <RepeatIcon size={12} strokeWidth={2.2} /> {repeatLabel(item.repeat)}
        </span>
      )}
    </span>
  )
}
