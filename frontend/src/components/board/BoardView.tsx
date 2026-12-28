import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, Check, Maximize2, Minimize2, Plus, SlidersHorizontal, X } from 'lucide-react'
import { useArrangeBoard, useBoard, useEditCard, useOrderCards, useRemoveCard, type BoardCard } from '../../api/boards'
import type { Interaction, ItemList, Task } from '../../api/types'
import { useConnection } from '../../lib/connection'
import ConfirmDialog from '../ConfirmDialog'
import AddCardSheet from './AddCardSheet'
import CardFace from './CardFace'
import CardSheet from './CardSheet'

export interface SpaceStuff {
  spaceId: number // 0 = Others
  spaceName: string
  notes: Interaction[]
  items: Task[]
  lists: ItemList[]
}

// A space as a board: each card is a view of what is saved in the space (or a habit, counter or tracker with its own log).
export default function BoardView({ space, onShowNotes }: { space: SpaceStuff; onShowNotes: () => void }) {
  const { data: board, isError, refetch } = useBoard(space.spaceId)
  const { offline, unreachable } = useConnection()
  const navigate = useNavigate()
  const arrange = useArrangeBoard(space.spaceId)
  const order = useOrderCards(space.spaceId)
  const edit = useEditCard()
  const remove = useRemoveCard()
  const [arranging, setArranging] = useState(false)
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [removing, setRemoving] = useState<BoardCard | null>(null)
  if (!board && (offline || unreachable)) {
    return (
      <p className="py-8 text-center text-[0.9375rem] text-text-muted">
        This board isn’t on this phone yet, because it hasn’t been opened here with a connection.{' '}
        <button type="button" onClick={onShowNotes} className="pressable font-medium text-accent">
          See the notes, to-dos and lists
        </button>
      </p>
    )
  }
  if (isError) {
    return (
      <p className="py-8 text-center text-[0.9375rem] text-text-muted">
        Couldn’t load this board.{' '}
        <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">
          Try again
        </button>
      </p>
    )
  }
  if (!board) return <p className="py-8 text-center text-[0.9375rem] text-text-muted">Loading…</p>
  const cards = board.cards
  const opened = cards.find((c) => c.id === openId)

  // The starting board isn't stored until something on it changes, and a card needs its stored id to be moved or logged on.
  async function stored(card?: BoardCard): Promise<number | null> {
    if (board!.stored) return card?.id ?? null
    const rows = await arrange.mutateAsync()
    return card ? rows.find((r) => r.position === card.position)?.id ?? null : null
  }

  async function open(card: BoardCard) {
    if (card.kind === 'notes') return onShowNotes()
    if (card.kind === 'people' || card.kind === 'birthdays') return navigate('/people')
    if (card.kind === 'question') return navigate(`/spaces/${space.spaceId}/chat?ask=${encodeURIComponent(card.settings.question ?? card.title)}`)
    setOpenId(card.id < 0 && ['habit', 'counter', 'tracker'].includes(card.kind) ? await stored(card) : card.id)
  }

  function move(index: number, by: number) {
    const ids = cards.map((c) => c.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id)
    order.mutate(ids)
  }

  return (
    <section aria-label="Board">
      {board.can_change && (
        <div className="mb-3 flex items-center justify-end gap-2">
          {cards.length > 0 && (
            <button
              type="button"
              aria-pressed={arranging}
              onClick={async () => {
                if (!arranging) await stored()
                setArranging((v) => !v)
              }}
              className={`pressable flex h-9 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium ${arranging ? 'bg-accent-soft text-accent' : 'text-text-muted'}`}
            >
              {arranging ? <Check size={15} strokeWidth={2.4} /> : <SlidersHorizontal size={15} strokeWidth={2} />}
              {arranging ? 'Done' : 'Arrange'}
            </button>
          )}
          <button type="button" onClick={() => setAdding(true)} className="pressable flex h-9 items-center gap-1 rounded-full bg-accent-soft px-3.5 text-[0.8125rem] font-semibold text-accent">
            <Plus size={16} strokeWidth={2.4} /> Add a card
          </button>
        </div>
      )}
      <div className="grid grid-flow-dense grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c, i) => (
          <div key={c.id} className={c.size === 'full' ? 'col-span-2' : ''}>
            {arranging ? (
              <div className="h-full rounded-2xl border-2 border-dashed border-border-strong bg-bg-card p-3">
                <p className="mb-2 truncate text-[0.9375rem] font-semibold">{c.title}</p>
                <div className="flex flex-wrap gap-1">
                  <Tool label={`Move ${c.title} up`} disabled={i === 0} onClick={() => move(i, -1)} icon={ArrowUp} />
                  <Tool label={`Move ${c.title} down`} disabled={i === cards.length - 1} onClick={() => move(i, 1)} icon={ArrowDown} />
                  <Tool
                    label={c.size === 'full' ? `Make ${c.title} smaller` : `Make ${c.title} wider`}
                    onClick={() => edit.mutate({ id: c.id, size: c.size === 'full' ? 'half' : 'full' })}
                    icon={c.size === 'full' ? Minimize2 : Maximize2}
                  />
                  <Tool label={`Remove ${c.title}`} danger onClick={() => (c.log?.last?.length || c.log?.streak ? setRemoving(c) : remove.mutate(c.id))} icon={X} />
                </div>
              </div>
            ) : (
              <CardFace card={c} space={space} onOpen={() => open(c)} cardId={() => stored(c)} />
            )}
          </div>
        ))}
      </div>
      {adding && <AddCardSheet space={space} cards={cards} onClose={() => setAdding(false)} />}
      {opened && <CardSheet card={opened} space={space} onClose={() => setOpenId(null)} />}
      {removing && (
        <ConfirmDialog
          title={`Remove “${removing.title}”?`}
          message="What you logged on this card is deleted with it and can’t be brought back."
          confirmLabel="Remove card"
          busy={remove.isPending}
          busyLabel="Removing…"
          onConfirm={() => remove.mutate(removing.id, { onSettled: () => setRemoving(null) })}
          onCancel={() => setRemoving(null)}
        />
      )}
    </section>
  )
}

function Tool({ label, icon: Icon, onClick, disabled, danger }: { label: string; icon: typeof X; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`pressable flex h-9 w-9 items-center justify-center rounded-full bg-bg-elevated disabled:opacity-30 ${danger ? 'text-danger' : 'text-text-muted'}`}
    >
      <Icon size={16} strokeWidth={2.2} />
    </button>
  )
}
