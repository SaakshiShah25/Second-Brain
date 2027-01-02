import { Check } from 'lucide-react'
import LinkChip from '../LinkChip'
import type { RoomTodo } from '../../api/sharing'
import { datedLabel, isoLocal, midSentence, timeLabel } from '../../lib/dates'

// One to-do in someone else's space: a tick (when you may), what it is, and whose it is.
export default function RoomTodoRow({ todo, canTick, where, onTick, onOpen }: { todo: RoomTodo; canTick: boolean; where?: string; onTick: () => void; onOpen: () => void }) {
  const late = !todo.done && !!todo.due_date && todo.due_date < isoLocal(new Date())
  const facts = todo.done ? ['Completed'] : [
    todo.due_date ? `Due ${midSentence([datedLabel(todo.due_date), timeLabel(todo.due_time)].filter(Boolean).join(', '))}` : '',
    where ?? (todo.list_id ? '' : `Owner: ${todo.for_you ? 'you' : todo.assignee_name}`),
    where ? '' : `added by ${todo.by_you ? 'you' : todo.by}`,
  ].filter(Boolean)
  return (
    <div className="flex items-start gap-3 px-4 py-3 lg:hover:bg-bg-hover">
      <button type="button" disabled={!canTick} onClick={onTick} aria-label={`${todo.done ? 'Reopen' : 'Mark done'}: ${todo.text}`} className="-m-3 flex-shrink-0 touch-manipulation p-3 disabled:opacity-50">
        <span className={`flex h-[1.375rem] w-[1.375rem] items-center justify-center rounded-full border-2 ${todo.done ? 'border-success bg-success text-white' : 'border-text-faint'}`}>
          {todo.done && <Check size={13} strokeWidth={3} />}
        </span>
      </button>
      <div className="min-w-0 flex-1">
      <button type="button" onClick={onOpen} className="pressable block w-full text-left">
        <span className={`line-clamp-2 text-[0.9375rem] leading-snug ${todo.done ? 'text-text-faint line-through' : ''}`}>{todo.text}</span>
        <span className={`mt-0.5 block text-[0.8125rem] ${todo.done ? 'font-medium text-success' : late ? 'text-danger' : 'text-text-muted'}`}>{facts.join(' · ')}</span>
      </button>
      {todo.url && !todo.done && <LinkChip url={todo.url} className="mt-1.5" />}
      </div>
    </div>
  )
}
