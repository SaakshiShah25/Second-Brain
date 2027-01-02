import { useState } from 'react'
import type { PersonUpcoming } from '../api/types'

// What is coming up with someone. The server leaves out what is done, so a to-do ticked here is kept in its place, with its green tick,
// until the page is left (also when it was the only one).
export function useComingUp(upcoming: PersonUpcoming[]) {
  const [ticked, setTicked] = useState<{ row: PersonUpcoming; at: number }[]>([])
  const rows = upcoming.filter((e) => !ticked.some((x) => x.row.task_id === e.task_id))
  for (const x of ticked) rows.splice(x.at, 0, x.row)
  const keep = (row: PersonUpcoming) =>
    setTicked((was) => (was.some((x) => x.row.task_id === row.task_id) ? was : [...was, { row, at: rows.indexOf(row) }].sort((a, b) => a.at - b.at)))
  return { rows, keep }
}
