import { useEffect, useState } from 'react'
import { useCalendar } from '../api/calendar'
import { useTasks } from '../api/tasks'
import { shiftDays } from './dueReminder'
import { todayIso } from './items'
import { myDay } from './myToday'

export function useMyToday() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const today = todayIso()
  const { data } = useTasks('all')
  const { data: calendar } = useCalendar(today, shiftDays(today, 1))
  const events = calendar?.events ?? []
  return { ...myDay(data?.tasks ?? [], events, events, now), now, loaded: !!data, trouble: calendar?.trouble }
}
