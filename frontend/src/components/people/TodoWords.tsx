import type { Task } from '../../api/types'
import { dueLabel } from '../../lib/dates'

// What a to-do says on a person's page, and under it when it is due, or that it is done.
export default function TodoWords({ task }: { task: Task }) {
  const done = task.status === 'done'
  return (
    <>
      <span className={`block text-[0.9375rem] leading-snug ${done ? 'text-text-faint line-through' : ''}`}>{task.description}</span>
      {done ? (
        <span className="block text-[0.8125rem] font-medium text-success">Completed</span>
      ) : (
        task.due_date && <span className="block text-[0.8125rem] text-text-muted">{dueLabel(task.due_date, task.due_time)}</span>
      )}
    </>
  )
}
