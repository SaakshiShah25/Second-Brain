import { useEffect, useState } from 'react'
import { dayAndDate } from '../lib/dates'
import { todayIso } from '../lib/items'

// "Today is Saturday, 2 January", at the top of a page with dates on it, so "5 Jan" needs no second look at a calendar.
export default function TodayIs({ className = '' }: { className?: string }) {
  const [day, setDay] = useState(todayIso)
  useEffect(() => {
    // An app left open overnight is looked at again on another day.
    const look = () => setDay(todayIso())
    const every = window.setInterval(look, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.clearInterval(every)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  return <span className={className}>Today is {dayAndDate(day)}</span>
}
