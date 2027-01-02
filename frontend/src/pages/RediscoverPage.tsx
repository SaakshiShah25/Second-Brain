import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, Check, Clock, RotateCcw, Shuffle } from 'lucide-react'
import { usePutAway, useRediscover, type NowCard } from '../api/boards'
import { useCreateItem, useTasks, useUpdateTaskStatus } from '../api/tasks'
import Button from '../components/Button'
import DueReminderSheet from '../components/DueReminderSheet'
import { KindTile } from '../components/IconTile'
import ItemSheet from '../components/ItemSheet'
import LinkSheet from '../components/links/LinkSheet'
import PageHeader from '../components/PageHeader'
import { toast } from '../components/Toast'
import { isoLocal } from '../lib/dates'
import { isSavedLink } from '../lib/taskLink'

const WEEKLY = 'Look through Rediscover'

// Ideas and to-dos that were set aside, one at a time: do it, give it a day, keep it for later, or let it go.
export default function RediscoverPage() {
  const { data, isError, refetch, isFetching } = useRediscover()
  const { data: taskData } = useTasks('all')
  const navigate = useNavigate()
  const putAway = usePutAway()
  const setStatus = useUpdateTaskStatus()
  const create = useCreateItem()
  const [seen, setSeen] = useState<string[]>([])
  const [scheduling, setScheduling] = useState(false)
  const [open, setOpen] = useState(false)
  const key = (c: NowCard) => `${c.kind}${c.id}`
  const left = (data?.cards ?? []).filter((c) => !seen.includes(key(c)))
  const card = left[0]
  const task = card?.task_id ? taskData?.tasks.find((t) => t.id === card.task_id) : undefined
  const weekly = taskData?.tasks.some((t) => t.status === 'open' && t.description === WEEKLY)
  const next = () => card && setSeen((s) => [...s, key(card)])
  const put = (action: 'later' | 'stop') => {
    putAway.mutate({ kind: card.kind, id: card.id, action })
    next()
  }

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader
        title="Rediscover"
        subtitle="Things you set aside a while ago."
        backTo="/"
        backLabel="Home"
        actions={
          left.length > 1 ? (
            <button type="button" onClick={next} className="pressable flex h-10 items-center gap-1.5 px-2 text-[0.9375rem] font-medium text-text-muted">
              <Shuffle size={17} strokeWidth={2} /> Another
            </button>
          ) : undefined
        }
      />
      {isError && !data && (
        <p className="py-8 text-center text-[0.9375rem] text-text-muted">
          Couldn’t load this.{' '}
          <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">
            Try again
          </button>
        </p>
      )}
      {!data && !isError && <p className="py-8 text-center text-[0.9375rem] text-text-muted">Loading…</p>}
      {card && (
        <article className="lg:max-w-xl">
          <button
            type="button"
            onClick={() => (card.note_id ? navigate(`/note/${card.note_id}`) : setOpen(true))}
            className="pressable block w-full rounded-2xl border border-border bg-bg-card p-5 text-left"
          >
            <KindTile kind={card.note_id ? 'note' : task && isSavedLink(task) ? 'link' : 'todo'} className="mb-3" />
            <span className="line-clamp-6 text-lg leading-snug font-medium">{card.title}</span>
            <span className="mt-2 block text-[0.875rem] text-text-muted">{card.why}</span>
          </button>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {task ? (
              <>
                <Button
                  variant="primary"
                  onClick={() => {
                    setStatus.mutate({ taskId: task.id, status: 'done', repeats: !!task.repeat })
                    next()
                  }}
                >
                  <Check size={17} strokeWidth={2.2} /> Done
                </Button>
                <Button onClick={() => setScheduling(true)}>
                  <CalendarPlus size={17} strokeWidth={2} /> Pick a day
                </Button>
              </>
            ) : (
              <Button variant="primary" className="col-span-2" onClick={() => navigate(`/note/${card.note_id}`)}>
                Open the note
              </Button>
            )}
            <Button onClick={() => put('later')}>
              <Clock size={17} strokeWidth={2} /> Next week
            </Button>
            <Button onClick={() => put('stop')}>Let it go</Button>
          </div>
          <p className="mt-2.5 text-center text-[0.8125rem] text-text-faint">Letting go stops it coming up here. It isn’t deleted.</p>
        </article>
      )}
      {data && !card && (
        <div className="py-8 text-center">
          <p className="mb-3 text-[0.9375rem] text-text-muted">{data.cards.length ? 'That’s all for now.' : 'Nothing forgotten yet. Ideas and to-dos you leave for a while will come up here.'}</p>
          {data.cards.length > 0 && (
            <Button size="sm" disabled={isFetching} onClick={() => refetch().then(() => setSeen([]))}>
              <RotateCcw size={15} strokeWidth={2.1} /> Look again
            </Button>
          )}
        </div>
      )}
      {data && taskData && !weekly && (
        <button
          type="button"
          disabled={create.isPending}
          onClick={() => create.mutate({ description: WEEKLY, list_id: null, due_date: isoLocal(new Date(Date.now() + 7 * 86_400_000)), repeat: 'weekly' }, { onSuccess: () => toast('A weekly to-do was added.') })}
          className="pressable mx-auto mt-6 h-10 px-3 text-[0.875rem] font-medium text-text-muted"
        >
          Remind me every week
        </button>
      )}
      {scheduling && task && <DueReminderSheet task={task} onClose={() => {
        setScheduling(false)
        next()
      }} />}
      {open && task && (isSavedLink(task) ? <LinkSheet task={task} onClose={() => setOpen(false)} /> : <ItemSheet task={task} onClose={() => setOpen(false)} />)}
    </div>
  )
}
