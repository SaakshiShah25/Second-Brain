import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { useSharedWithMe, type GivenTodo } from '../../api/sharing'
import { toast } from '../Toast'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import RoomTodoRow from './RoomTodoRow'

// On the to-do page: what is yours to do in spaces other people shared with you.
export default function GivenToYou() {
  const { data } = useSharedWithMe()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const tick = useMutation({
    mutationFn: (t: GivenTodo) => api.patch(`/api/shared/${t.space_id}/todos/${t.id}`, { done: true }),
    onSuccess: () => toast('Marked as completed'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['shared'] }),
  })
  if (!data?.todos.length) return null
  return (
    <section className="mb-5" aria-label="From shared spaces">
      <h3 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">
        From shared spaces<span className="font-medium normal-case tracking-normal opacity-80"> · {data.todos.length}</span>
      </h3>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
        {data.todos.map((t) => (
          <RoomTodoRow key={t.id} todo={t} canTick={t.can_tick && !tick.isPending} where={t.space} onTick={() => tick.mutate(t)} onOpen={() => navigate(`/shared/${t.space_id}`)} />
        ))}
      </div>
    </section>
  )
}
