import { ChevronRight, Plane } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useTasks } from '../../api/tasks'
import type { PersonUpcoming } from '../../api/types'
import { friendlyDate, midSentence } from '../../lib/dates'
import { itemPath } from '../../lib/items'
import { hue } from '../../lib/kinds'
import Celebrate from '../Celebrate'
import Tick from '../Tick'
import IconTile, { KindTile, type TileSize } from '../IconTile'

export const upcomingTile = (kind: PersonUpcoming['kind'], size: TileSize = 'sm') => (kind === 'away' ? <IconTile icon={Plane} color={hue('sky')} size={size} /> : <KindTile kind={kind === 'date' ? 'birthday' : 'todo'} size={size} />)
const inDays = (n: number) => (n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`)

export const whenUpcoming = (e: PersonUpcoming) => (e.kind === 'away' ? `Back ${midSentence(friendlyDate(e.date))}` : inDays(e.in_days))

// What is dated with this person in the next 30 days: a birthday, a to-do, a trip they are on.
export default function ComingUp({ upcoming, onTick }: { upcoming: PersonUpcoming[]; onTick: (row: PersonUpcoming) => void }) {
  const navigate = useNavigate()
  const { data } = useTasks('all')
  const todos = upcoming.flatMap((e) => (e.kind === 'todo' ? (data?.tasks.filter((t) => t.id === e.task_id) ?? []) : []))
  return (
    <>
    <Celebrate items={todos.map((t) => ({ id: t.id, done: t.status === 'done' }))} />
    <ul className="divide-y divide-border">
      {upcoming.map((e, i) => {
        const task = e.kind === 'todo' ? data?.tasks.find((t) => t.id === e.task_id) : undefined
        if (e.kind === 'todo' && data && !task) return null // deleted in its sheet
        const done = task?.status === 'done'
        const row = (
          <>
            {!task && upcomingTile(e.kind)}
            <span className="min-w-0 flex-1">
              <span className={`block text-[0.9375rem] leading-snug ${done ? 'text-text-faint line-through' : ''}`}>{e.label}</span>
              <span className={`block text-[0.8125rem] font-medium ${done ? 'text-success' : 'text-accent'}`}>{done ? 'Completed' : whenUpcoming(e)}</span>
            </span>
          </>
        )
        const cls = 'flex w-full items-center gap-3 px-4 py-2.5 text-left'
        return (
          <li key={`${e.kind}-${e.task_id ?? i}`} className="flex items-center">
            {task && <Tick task={task} className="ml-1.5 h-12 w-11" onTick={() => onTick(e)} />}
            {e.task_id != null ? (
              <button type="button" onClick={() => navigate(itemPath(e.task_id as number))} className={`pressable ${cls} ${task ? 'min-w-0 flex-1 pl-1' : ''}`}>
                {row}
                <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
              </button>
            ) : (
              <div className={cls}>{row}</div>
            )}
          </li>
        )
      })}
    </ul>
    </>
  )
}
