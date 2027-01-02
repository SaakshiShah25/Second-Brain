import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { useUpdateTaskStatus } from '../api/tasks'
import type { Task } from '../api/types'
import { PRIORITIES, priorityOf } from '../lib/taskOptions'

// The round tick of a to-do wherever it isn't an ItemRow: a circle in the colour of its priority, green when it is done, and a second tap
// takes it back. One that repeats moves on to its next date, so its tick shows for a moment only. `onTick`: told first, so that a list can
// keep the row in its place.
export default function Tick({ task, small = false, onTick, className = 'h-11 w-10' }: { task: Task; small?: boolean; onTick?: () => void; className?: string }) {
  const { mutate } = useUpdateTaskStatus()
  const [heard, setHeard] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const done = task.status === 'done'
  const green = done || heard
  const priority = priorityOf(task)
  const ring = green || priority === 'normal' ? undefined : PRIORITIES.find((p) => p.value === priority)?.color
  return (
    <button
      type="button"
      aria-label={green ? `Reopen ${task.description}` : `Mark ${task.description} done`}
      disabled={heard}
      onClick={() => {
        if (task.repeat && !done) {
          setHeard(true)
          timer.current = window.setTimeout(() => setHeard(false), 1500)
        } else onTick?.()
        mutate({ taskId: task.id, status: done ? 'open' : 'done', repeats: !!task.repeat })
      }}
      className={`pressable flex flex-shrink-0 touch-manipulation items-center justify-center ${className}`}
    >
      <span
        className={`flex items-center justify-center rounded-full border-2 transition-colors ${small ? 'h-[1.125rem] w-[1.125rem]' : 'h-[1.375rem] w-[1.375rem]'} ${green ? 'border-success bg-success text-white' : 'border-text-faint'}`}
        style={ring ? { borderColor: ring } : undefined}
      >
        {green && <Check size={small ? 11 : 13} strokeWidth={3} />}
      </span>
    </button>
  )
}
