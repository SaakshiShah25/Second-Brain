import { Fragment, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragOverEvent } from '@dnd-kit/core'
import { ArrowDown, ArrowUp, Check, ChevronRight, Maximize2, Minimize2, Plus, X } from 'lucide-react'
import { useArrangeBoard, useBoard, useEditCard, useOrderCards, useRemoveCard, type BoardCard } from '../../api/boards'
import { useDocuments } from '../../api/documents'
import { usePeople } from '../../api/people'
import type { Interaction, ItemList, Task } from '../../api/types'
import { useConnection } from '../../lib/connection'
import { buzz, dragOn, moveIn } from '../../lib/order'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import AddCardSheet from './AddCardSheet'
import CardFace, { isEmptyCard } from './CardFace'
import CardSheet from './CardSheet'
import InitiativeThings from '../InitiativeThings'
import { type Kind } from '../../lib/kinds'
import { isSavedLink } from '../../lib/taskLink'
import { KindTile } from '../IconTile'

export interface SpaceStuff {
  spaceId: number // 0 = Others
  spaceName: string
  notes: Interaction[]
  items: Task[]
  lists: ItemList[]
}

// A space as a board: each card shows what is saved in the space and can be used where it is (tick, log). While arranging, cards are
// dragged, made wider or narrower, and removed; the arrows do the same without dragging.
export default function BoardView({ space, arranging, onArranging, onPart }: { space: SpaceStuff; arranging: boolean; onArranging: (on: boolean) => void; onPart: (part: 'notes' | 'links' | 'todos') => void }) {
  const { data: board, isError, refetch } = useBoard(space.spaceId)
  const { data: papers } = useDocuments()
  const { data: people } = usePeople()
  const { offline, unreachable } = useConnection()
  const navigate = useNavigate()
  const arrange = useArrangeBoard(space.spaceId)
  const order = useOrderCards(space.spaceId)
  const edit = useEditCard()
  const remove = useRemoveCard()
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [removing, setRemoving] = useState<BoardCard | null>(null)
  const [draggingId, setDraggingId] = useState<number | null>(null)
  // The order just chosen, shown until the server's answer has it too.
  const [moved, setMoved] = useState<number[] | null>(null)
  const lastOver = useRef<number | null>(null)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 260, tolerance: 8 } }))

  const message = (text: string, action: string, onClick: () => void) => (
    <p className="py-8 text-center text-[0.9375rem] text-text-muted">
      {text}{' '}
      <button type="button" onClick={onClick} className="pressable font-medium text-accent">
        {action}
      </button>
    </p>
  )
  if (!board && (offline || unreachable)) return message('This board hasn’t been opened on this device yet, so it needs a connection.', 'See the notes', () => onPart('notes'))
  if (isError && !board) return message('Couldn’t load this board.', 'Try again', () => refetch())
  if (!board) return <p className="py-8 text-center text-[0.9375rem] text-text-muted">Loading…</p>

  // Lists are one section with all of them in it. A board arranged earlier may still hold a card for a single list: those are left out.
  const own = board.cards.filter((c) => c.kind !== 'list')
  const all = moved ? own.sort((a, b) => moved.indexOf(a.id) - moved.indexOf(b.id)) : own
  const paperCount = (papers?.documents ?? []).filter((d) => (d.initiative_id ?? 0) === space.spaceId).length
  const cards = arranging ? all : all.filter((c) => !isEmptyCard(c, space, paperCount, people?.people.length ?? 0))
  // What the space holds that no card on the page shows, so nothing is ever out of reach.
  const has = (kind: BoardCard['kind']) => cards.some((c) => c.kind === kind)
  const openCount = (test: (t: Task) => boolean) => space.items.filter((t) => t.status === 'open' && test(t)).length
  const hasLists = space.lists.length > 0 || space.items.some((t) => t.list_id)
  const afterTodos = cards.findIndex((c) => c.kind === 'todos') + 1 // no to-dos card: the lists come first
  const rest: { part: 'notes' | 'links' | 'todos'; label: string; count: number; kind: Kind }[] = [
    { part: 'todos' as const, label: 'To-dos', count: has('todos') ? 0 : openCount((t) => !t.list_id), kind: 'todo' as const },
    { part: 'notes' as const, label: 'Notes', count: has('notes') ? 0 : space.notes.length, kind: 'note' as const },
    { part: 'links' as const, label: 'Links', count: has('links') ? 0 : openCount(isSavedLink), kind: 'link' as const },
  ].filter((r) => r.count > 0)
  const opened = all.find((c) => c.id === openId)
  const dragging = all.find((c) => c.id === draggingId)

  // The starting board isn't stored until something on it changes, and a card needs its stored id to be moved or logged on.
  async function stored(card?: BoardCard): Promise<number | null> {
    if (board!.stored) return card?.id ?? null
    const rows = await arrange.mutateAsync()
    return card ? rows.find((r) => r.position === card.position)?.id ?? null : null
  }

  async function open(card: BoardCard) {
    if (card.kind === 'todos') return onPart('todos')
    if (card.kind === 'notes') return onPart('notes')
    if (card.kind === 'links') return onPart('links')
    if (card.kind === 'people' || card.kind === 'birthdays') return navigate('/people')
    if (card.kind === 'question') return navigate(`/?space=${space.spaceId}&ask=${encodeURIComponent(card.settings.question ?? card.title)}`)
    setOpenId(card.id < 0 && ['habit', 'counter', 'tracker'].includes(card.kind) ? await stored(card) : card.id)
  }

  const placed = (id: number, to: number) => {
    const ids = all.map((c) => c.id)
    return to < 0 || to >= ids.length ? ids : moveIn(ids, id, ids[to])
  }
  async function save(shown: number[]) {
    // The cards for a single list are not on the page, but they are on the board: they keep the last places.
    let ids = [...shown, ...board!.cards.filter((c) => c.kind === 'list').map((c) => c.id)]
    setMoved(ids)
    try {
      if (!board!.stored) {
        // Moving a card is the first change to a starting board: it is written down, and its cards get their own ids.
        const at = new Map(board!.cards.map((c) => [c.id, c.position]))
        const rows = await arrange.mutateAsync()
        ids = ids.map((id) => rows.find((r) => r.position === at.get(id))?.id ?? id)
        setMoved(ids)
      }
      await order.mutateAsync(ids)
    } catch {
      // said by the app; the cards go back
    }
    setMoved(null)
  }
  const put = (id: number, to: number) => void save(placed(id, to))
  // While a card is held over another, the others make room; letting go keeps it there.
  const onDragOver = (e: DragOverEvent) => {
    const over = e.over ? Number(e.over.id) : null
    if (over === null || over === lastOver.current) return
    lastOver.current = over
    if (over !== Number(e.active.id)) setMoved(placed(Number(e.active.id), all.findIndex((c) => c.id === over)))
  }
  const onDragEnd = () => {
    setDraggingId(null)
    const before = board.cards.filter((c) => c.kind !== 'list')
    if (moved && moved.some((id, i) => id !== before[i]?.id)) void save(moved)
    else setMoved(null)
  }

  const lists = !arranging && hasLists && (
    <div key="lists" className="col-span-2 lg:self-start">
      <InitiativeThings only="lists" short items={space.items} labels={space.lists} spaceId={space.spaceId || null} spaceName={space.spaceName} />
    </div>
  )
  const face = (c: BoardCard) => <CardFace card={c} space={space} onOpen={() => open(c)} cardId={() => stored(c)} />
  // Arranging works on stored cards only: their ids are what is moved and removed.
  const ready = board.stored

  return (
    <section aria-label={space.spaceName}>
      {arranging && (
        <div className="mb-3 flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[0.875rem] text-text-muted">Move, widen or remove cards.</p>
          <Button size="sm" variant="primary" onClick={() => onArranging(false)}>
            <Check size={16} strokeWidth={2.4} /> Done
          </Button>
        </div>
      )}
      {arranging && !ready ? (
        <StoreFirst run={stored} />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          onDragStart={(e) => {
            buzz()
            lastOver.current = null
            setDraggingId(Number(e.active.id))
          }}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setDraggingId(null)
            setMoved(null)
          }}
        >
          <div className="grid grid-flow-dense grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3">
            {afterTodos === 0 && lists}
            {cards.map((c, i) => (
              <Fragment key={c.id}>
              <div className={c.size === 'full' ? 'col-span-2' : ''}>
                {arranging ? (
                  <Movable id={c.id} framed>
                    <div inert>{face(c)}</div>
                    <div className="absolute inset-x-0 bottom-0 flex justify-center gap-0.5 rounded-b-2xl border-t border-border bg-bg-elevated p-1">
                      <Tool label={`Move ${c.title} earlier`} disabled={i === 0} onClick={() => put(c.id, i - 1)} icon={ArrowUp} />
                      <Tool label={`Move ${c.title} later`} disabled={i === cards.length - 1} onClick={() => put(c.id, i + 1)} icon={ArrowDown} />
                      <Tool label={c.size === 'full' ? `Make ${c.title} narrower` : `Make ${c.title} wider`} onClick={() => edit.mutate({ id: c.id, size: c.size === 'full' ? 'half' : 'full' })} icon={c.size === 'full' ? Minimize2 : Maximize2} />
                      <Tool label={`Remove ${c.title}`} danger onClick={() => (c.log?.last?.length || c.log?.streak ? setRemoving(c) : remove.mutate(c.id))} icon={X} />
                    </div>
                  </Movable>
                ) : (
                  <Movable id={c.id} disabled={!board.can_change || offline || unreachable}>
                    {face(c)}
                  </Movable>
                )}
              </div>
              {i + 1 === afterTodos && lists}
              </Fragment>
            ))}
          </div>
          <DragOverlay dropAnimation={null}>{dragging && <div className="rounded-2xl opacity-95 shadow-float">{face(dragging)}</div>}</DragOverlay>
        </DndContext>
      )}
      {!arranging && rest.length > 0 && (
        <ul className="mt-2.5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
          {rest.map((r) => (
            <li key={r.part}>
              <button type="button" onClick={() => onPart(r.part)} className="pressable flex min-h-12 w-full items-center gap-3 px-3.5 text-left">
                <KindTile kind={r.kind} size="xs" />
                <span className="flex-1 text-[0.9375rem]">{r.label}</span>
                <span className="text-[0.875rem] text-text-faint tabular-nums">{r.count}</span>
                <ChevronRight size={16} strokeWidth={2} className="text-text-faint" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!arranging && cards.length === 0 && rest.length === 0 && !hasLists && <p className="px-1 pt-6 pb-4 text-center text-[0.9375rem] text-text-muted">Nothing in {space.spaceName} yet. Write or say something below, or add a card.</p>}
      {board.can_change && !arranging && (
        <button type="button" onClick={() => setAdding(true)} className="pressable mx-auto mt-3 flex h-10 items-center gap-1.5 rounded-full px-4 text-[0.875rem] font-medium text-text-muted">
          <Plus size={16} strokeWidth={2.2} /> Add a card
        </button>
      )}
      {board.can_change && !arranging && cards.length > 1 && <p className="mt-1 text-center text-[0.8125rem] text-text-faint">Hold a card and drag it to move it.</p>}
      {adding && <AddCardSheet space={space} cards={all} onClose={() => setAdding(false)} />}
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

// The first time a board is arranged, the starting board is written down before its cards can be moved.
function StoreFirst({ run }: { run: () => Promise<unknown> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  if (state === 'idle') {
    setState('busy')
    queueMicrotask(() => run().catch(() => setState('failed')))
  }
  return (
    <p className="py-8 text-center text-[0.9375rem] text-text-muted">
      {state === 'failed' ? (
        <button type="button" onClick={() => setState('idle')} className="pressable font-medium text-accent">
          Couldn’t open this for arranging. Try again
        </button>
      ) : (
        'One moment…'
      )}
    </p>
  )
}

// A card that can be held and moved. `framed`: while arranging, with room for its buttons.
function Movable({ id, framed = false, disabled = false, children }: { id: number; framed?: boolean; disabled?: boolean; children: ReactNode }) {
  const drag = useDraggable({ id, disabled })
  const drop = useDroppable({ id, disabled })
  return (
    <div
      ref={(node) => {
        drag.setNodeRef(node)
        drop.setNodeRef(node)
      }}
      {...dragOn(drag.listeners)}
      onContextMenu={(e) => window.matchMedia('(pointer: coarse)').matches && e.preventDefault()}
      className={`relative h-full rounded-2xl bg-bg-card select-none [-webkit-touch-callout:none] ${drag.isDragging ? 'opacity-30' : ''} ${framed ? 'pb-10 ring-1 ring-border-strong' : ''}`}
      style={{ touchAction: 'manipulation', cursor: framed ? 'grab' : undefined }}
    >
      {children}
    </div>
  )
}

function Tool({ label, icon: Icon, onClick, disabled, danger }: { label: string; icon: typeof X; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className={`pressable flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-30 ${danger ? 'text-danger' : 'text-text-muted'}`}
    >
      <Icon size={16} strokeWidth={2.1} />
    </button>
  )
}
