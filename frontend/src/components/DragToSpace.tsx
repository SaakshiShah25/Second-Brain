import { useState, type ReactNode } from 'react'
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useInitiatives } from '../api/initiatives'
import ConfirmDialog from './ConfirmDialog'
import type { Initiative, Task } from '../api/types'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { buzz, dragOn } from '../lib/order'
import { taskInitiativeId, tint } from '../lib/taskOptions'
import { useMoveItem } from '../lib/useMoveItem'

// Wraps an open item so it can be picked up (a press-and-hold on a phone, a drag with the mouse) and dropped on
// a space. Done items aren't draggable. Must sit inside <DragToSpace>.
export function Draggable({ task, flash = false, children }: { task: Task; flash?: boolean; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled: task.status !== 'open' })
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} data-task-id={task.id} style={{ opacity: isDragging ? 0.35 : 1, touchAction: 'manipulation' }} className={`outline-none ${flash ? 'row-flash' : ''}`}>
      {children}
    </div>
  )
}

// The same, for a row that can also be put higher or lower among the ones beside it (`group`: they share a heading or a list).
export function Sortable({ task, group, flash = false, children }: { task: Task; group: string; flash?: boolean; children: ReactNode }) {
  const { listeners, setNodeRef, isDragging, transform, transition } = useSortable({ id: task.id, data: { group }, disabled: task.status !== 'open' })
  return (
    <div
      ref={setNodeRef}
      {...dragOn(listeners)}
      data-task-id={task.id}
      style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.35 : 1, touchAction: 'manipulation' }}
      className={`bg-bg-card outline-none select-none [-webkit-touch-callout:none] ${flash ? 'row-flash' : ''}`}
    >
      {children}
    </div>
  )
}

// A space under the finger (or mouse) wins; then the row it is nearest to, among its own; else the space it overlaps most.
const collide: CollisionDetection = (args) => {
  const group = args.active.data.current?.group
  const spaces = { ...args, droppableContainers: args.droppableContainers.filter((c) => String(c.id).startsWith('space:')) }
  const under = pointerWithin(spaces)
  if (under.length > 0) return under
  if (group === undefined) return rectIntersection(spaces)
  return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.data.current?.group === group) })
}

// While an item is being dragged: every space as a place to drop it (also the ones that hold nothing yet).
function DropTray({ initiatives, currentId, small }: { initiatives: Initiative[]; currentId: number | null; small: boolean }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 z-40 px-4" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 5rem)' }}>
      <div className={`pointer-events-auto mx-auto max-w-[480px] rounded-2xl border border-border-strong bg-bg-card shadow-float ${small ? 'p-2' : 'p-3'}`} style={{ animation: 'fade-in 0.15s ease-out' }}>
        {!small && <p className="mb-2 text-[0.875rem] font-semibold text-text-muted">Drop on a space</p>}
        <div className={`flex flex-wrap ${small ? 'gap-1.5' : 'gap-2'}`}>
          {[...initiatives.map((i) => ({ id: i.id, name: i.name, initiative: i as Initiative | null })), { id: 0, name: 'Others', initiative: null }].map((c) => (
            <DropChip key={c.id} id={c.id} name={c.name} initiative={c.initiative} current={(currentId ?? 0) === c.id} small={small} />
          ))}
        </div>
      </div>
    </div>
  )
}

function DropChip({ id, name, initiative, current, small }: { small: boolean; id: number; name: string; initiative: Initiative | null; current: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `space:${id}` })
  const style = getInitiativeStyle(initiative)
  const color = style?.color ?? '#78716c'
  return (
    <span
      ref={setNodeRef}
      className={`flex items-center gap-1.5 rounded-full border font-medium leading-none transition-transform ${small ? 'h-8 px-2.5 text-[0.8125rem]' : 'h-10 px-3.5 text-[0.9375rem]'}`}
      style={{
        color: isOver ? 'var(--sb-bg-card)' : color,
        backgroundColor: isOver ? color : current ? tint(color, 12) : undefined,
        borderColor: isOver ? color : tint(color, 40),
        transform: isOver ? 'scale(1.06)' : undefined,
      }}
    >
      {style && <style.Icon size={15} strokeWidth={2.2} />}
      {name}
    </span>
  )
}

// Drag-an-item-onto-a-space for everything inside it: the drop tray appears while dragging, the item moves when
// released on a space, and the "move its note too?" question follows (useMoveItem).
// `onOrder`: a <Sortable> row was let go over another of its group.
export default function DragToSpace({ tasks, onOrder, children }: { tasks: Task[]; onOrder?: (moved: Task, over: number) => void; children: ReactNode }) {
  const { data: initiatives } = useInitiatives()
  const { move, prompt } = useMoveItem()
  const [draggingId, setDraggingId] = useState<number | null>(null)
  // Dropping on a space asks "Move to X?" before anything moves.
  const [dropped, setDropped] = useState<{ task: Task; spaceId: number | null } | null>(null)
  const dragging = tasks.find((t) => t.id === draggingId) ?? null
  // Press and hold (a phone) or drag (a mouse) to pick an item up; plain taps and scrolling still work.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )

  function onDragEnd(e: DragEndEvent) {
    setDraggingId(null)
    const task = tasks.find((t) => t.id === e.active.id)
    const target = String(e.over?.id ?? '')
    if (task && typeof e.over?.id === 'number' && e.over.id !== task.id) return onOrder?.(task, e.over.id)
    if (!task || !/^space:\d+$/.test(target)) return
    const id = Number(target.split(':')[1])
    const spaceId = id === 0 ? null : id
    if (spaceId !== taskInitiativeId(task)) setDropped({ task, spaceId })
  }

  return (
    <DndContext sensors={sensors} collisionDetection={collide} onDragStart={(e) => {
        buzz()
        setDraggingId(Number(e.active.id))
      }} onDragEnd={onDragEnd} onDragCancel={() => setDraggingId(null)}>
      {children}
      {prompt}
      {dropped && (
        <ConfirmDialog
          tone="primary"
          title={`Move to ${dropped.spaceId === null ? 'Others' : (initiatives?.find((i) => i.id === dropped.spaceId)?.name ?? 'that space')}?`}
          message={`“${dropped.task.description}” will be filed there instead.`}
          confirmLabel="Move"
          onCancel={() => setDropped(null)}
          onConfirm={() => {
            void move(dropped.task, dropped.spaceId)
            setDropped(null)
          }}
        />
      )}
      {dragging && <DropTray initiatives={initiatives ?? []} currentId={taskInitiativeId(dragging)} small={!!onOrder} />}
      <DragOverlay dropAnimation={null}>
        {dragging && <div className="rounded-2xl border border-border-strong bg-bg-card px-4 py-3 text-[0.9375rem] shadow-card">{dragging.description}</div>}
      </DragOverlay>
    </DndContext>
  )
}
