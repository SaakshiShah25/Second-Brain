import { useCallback, useEffect, useState } from 'react'
import { useCalendar } from '../api/calendar'
import { useTasks, useUpdateTaskStatus } from '../api/tasks'
import type { Task } from '../api/types'
import { shiftDays } from './dueReminder'
import { todayIso } from './items'
import { myDay } from './myToday'

export function useMyToday() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  // What was ticked on this page stays where it was, with its green tick, until the page is left; a second tap takes the tick back.
  const [ticked, setTicked] = useState<ReadonlyMap<number, Task>>(new Map())
  const { mutate } = useUpdateTaskStatus()
  const tick = useCallback(
    (task: Task) => {
      const done = task.status !== 'done'
      const keep = (on: boolean) =>
        setTicked((was) => {
          const next = new Map(was)
          if (on) next.set(task.id, { ...task, status: 'open' })
          else next.delete(task.id)
          return next
        })
      keep(done)
      mutate({ taskId: task.id, status: done ? 'done' : 'open', repeats: !!task.repeat }, { onError: () => keep(!done) })
    },
    [mutate],
  )
  const today = todayIso()
  const { data } = useTasks('all')
  const { data: calendar } = useCalendar(today, shiftDays(today, 1))
  const events = calendar?.events ?? []
  return { ...myDay(data?.tasks ?? [], events, events, now, ticked), now, tick, loaded: !!data, trouble: calendar?.trouble }
}
