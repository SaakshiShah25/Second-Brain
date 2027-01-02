import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { useSharedWithMe, type GivenTodo } from '../../api/sharing'
import Celebrate from '../Celebrate'
import { toast } from '../Toast'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import RoomTodoRow from './RoomTodoRow'

// On the to-do page: what is yours to do in spaces other people shared with you.
export default function GivenToYou() {
  const { data } = useSharedWithMe()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // What was ticked here stays in its place (`at`), with its green tick, until the page is left; a second tap takes the tick back.
  const [ticked, setTicked] = useState<{ todo: GivenTodo; at: number }[]>([])
  const without = (id: number) => setTicked((was) => was.filter((x) => x.todo.id !== id))
  const tick = useMutation({
    mutationFn: ({ todo: t }: { todo: GivenTodo; at: number }) => api.patch(`/api/shared/${t.space_id}/todos/${t.id}`, { done: !t.done }),
    onMutate: ({ todo, at }) => (todo.done ? without(todo.id) : setTicked((was) => [...was, { todo: { ...todo, done: true }, at }].sort((a, b) => a.at - b.at))),
    onSuccess: (_, { todo }) => toast(todo.done ? 'Reopened' : 'Marked as completed'),
    onError: (_, { todo }) => !todo.done && without(todo.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['shared'] }),
  })
  const rows = (data?.todos ?? []).filter((t) => !ticked.some((x) => x.todo.id === t.id))
  const left = rows.length
  for (const x of ticked) rows.splice(x.at, 0, x.todo)
  if (!rows.length) return null
  return (
    <section className="mb-5" aria-label="From shared spaces">
      <h3 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">
        From shared spaces<span className="font-medium normal-case tracking-normal opacity-80"> · {left || 'done'}</span>
      </h3>
      <Celebrate items={rows} />
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
        {rows.map((t, at) => (
          <RoomTodoRow key={t.id} todo={t} canTick={t.can_tick && !tick.isPending && !(t.done && t.repeat)} where={t.space} onTick={() => tick.mutate({ todo: t, at })} onOpen={() => navigate(`/shared/${t.space_id}`)} />
        ))}
      </div>
    </section>
  )
}
