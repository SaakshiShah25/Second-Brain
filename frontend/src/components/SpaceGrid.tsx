import { useState, type ReactNode } from 'react'
import { ArrowDownUp, GripVertical, Move, Trash2 } from 'lucide-react'
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useReorderInitiatives } from '../api/initiatives'
import type { Initiative } from '../api/types'
import { buzz } from '../lib/order'
import Button from './Button'
import DeleteSpaceDialog from './DeleteSpaceDialog'
import { ListGroup, ListRow } from './ListGroup'
import Sheet from './Sheet'
import { TILES } from './SpaceTile'

// One tile that can be picked up and dropped on another. "Others" (id 0) always stays last, so it is neither.
function Slot({ id, moving, sorting, onMenu, children }: { id: number; moving: boolean; sorting: boolean; onMenu: (id: number) => void; children: ReactNode }) {
  const movable = id !== 0
  const drag = useSortable({ id, disabled: !movable })
  return (
    <div
      ref={drag.setNodeRef}
      {...drag.listeners}
      onContextMenu={(e) => {
        // A mouse's right-click opens the menu. A phone's long press is handled when the finger lifts (see onDragEnd),
        // so the phone's own pop-up menu is only silenced.
        e.preventDefault()
        if (movable && !sorting && !(e.nativeEvent as unknown as { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents) onMenu(id)
      }}
      // While the order is being changed a tap opens nothing: these are things to move.
      onClickCapture={(e) => {
        if (!sorting) return
        e.preventDefault()
        e.stopPropagation()
      }}
      className={`relative h-full rounded-2xl outline-none select-none [-webkit-touch-callout:none] ${sorting && !movable ? 'opacity-50' : ''} ${drag.isDragging ? 'outline-2 outline-offset-0 outline-accent outline-dashed' : ''}`}
      style={{
        opacity: drag.isDragging ? 0.35 : 1,
        touchAction: 'manipulation',
        transform: CSS.Translate.toString(drag.transform),
        transition: drag.transition,
      }}
    >
      {/* The others stir while one is held, as icons on a phone's home screen do: everything here can change places. */}
      <div className={`h-full ${moving && movable && !drag.isDragging ? 'tile-stir' : ''}`}>{children}</div>
      {sorting && movable && (
        <span aria-hidden="true" className="pointer-events-none absolute right-2.5 bottom-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-bg-card text-text-muted shadow-card">
          <GripVertical size={17} strokeWidth={2.2} />
        </span>
      )}
    </div>
  )
}

// The tiles of the spaces. Press and hold one (a phone) or drag it (a mouse), then drop it on another to put it
// in that place. Held and let go without moving, it opens a small menu; "Change the order" there is for who didn't know.
// The order is saved (server and this device) and is what the rest of the app uses too.
// `all` is every space in the user's current order, including ones with nothing in them yet (so not shown here).
export default function SpaceGrid<T extends { id: number }>({
  blocks,
  all,
  renderTile,
  trailing,
}: {
  blocks: T[]
  all: Initiative[]
  renderTile: (block: T) => ReactNode
  // After the last tile, never draggable (the "New space" tile).
  trailing?: ReactNode
}) {
  const reorder = useReorderInitiatives()
  // The space whose menu is open (held a tile and let go without dragging, or right-clicked it).
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const menuSpace = all.find((i) => i.id === menuFor)
  const [sorting, setSorting] = useState(false)
  const [deleting, setDeleting] = useState<number | null>(null)
  const deletingSpace = all.find((i) => i.id === deleting)
  const [draggingId, setDraggingId] = useState<number | null>(null)
  // Plain taps and scrolling still work: a touch has to rest for a moment (and a mouse move a little) to pick a tile up.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: sorting ? 120 : 260, tolerance: 8 } }),
  )
  const dragging = blocks.find((b) => b.id === draggingId) ?? null

  function onDragEnd(e: DragEndEvent) {
    setDraggingId(null)
    const from = Number(e.active.id)
    const to = e.over ? Number(e.over.id) : NaN
    // Held a tile and let go without moving it: that asks for its menu, not for another place.
    const touched = typeof TouchEvent !== 'undefined' && e.activatorEvent instanceof TouchEvent
    if (touched && from !== 0 && Math.hypot(e.delta.x, e.delta.y) < 12) {
      if (!sorting) setMenuFor(from)
      return
    }
    const shown = blocks.map((b) => b.id).filter((id) => id !== 0)
    const a = shown.indexOf(from)
    const b = shown.indexOf(to)
    if (a < 0 || b < 0 || a === b) return
    // The dragged tile takes the dropped-on tile's place; the others shift along.
    const next = [...shown]
    next.splice(a, 1)
    next.splice(b, 0, from)
    // Spaces not shown (nothing in them yet) keep their own places in the full order.
    const ids = all.map((i) => i.id)
    const slots = ids.map((id, i) => (shown.includes(id) ? i : -1)).filter((i) => i >= 0)
    const order = [...ids]
    slots.forEach((slot, k) => {
      order[slot] = next[k]
    })
    reorder.mutate(order)
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={(e) => {
        buzz()
        setDraggingId(Number(e.active.id))
      }} onDragEnd={onDragEnd} onDragCancel={() => setDraggingId(null)}>
      {sorting && (
        <div className="sticky top-0 z-10 mb-3 flex items-center gap-3 rounded-2xl bg-bg-card py-2 pr-2 pl-4 shadow-card ring-1 ring-border">
          <p className="min-w-0 flex-1 text-[0.9375rem]">Drag the spaces into the order you like.</p>
          <Button size="sm" variant="primary" onClick={() => setSorting(false)}>Done</Button>
        </div>
      )}
      <div className={TILES}>
        <SortableContext items={blocks.filter((b) => b.id !== 0).map((b) => b.id)} strategy={rectSortingStrategy}>
        {blocks.map((b) => (
          <Slot key={b.id} id={b.id} moving={sorting || draggingId !== null} sorting={sorting} onMenu={setMenuFor}>
            {renderTile(b)}
          </Slot>
        ))}
        </SortableContext>
        {!sorting && trailing}
      </div>
      {!sorting && blocks.filter((b) => b.id !== 0).length > 1 && (
        <button type="button" onClick={() => setSorting(true)} className="pressable mt-2 flex h-10 items-center gap-1.5 px-1 text-[0.875rem] font-medium text-text-muted">
          <ArrowDownUp size={15} strokeWidth={2.2} /> Change the order
        </button>
      )}
      {menuSpace && (
        <Sheet onClose={() => setMenuFor(null)} title={menuSpace.name}>
          <ListGroup>
            {all.length > 1 && (
              <ListRow
                icon={ArrowDownUp}
                label="Change the order"
                detail="Or hold a space and drag it, any time"
                onClick={() => {
                  setSorting(true)
                  setMenuFor(null)
                }}
              />
            )}
            <ListRow
              icon={Trash2}
              danger
              label="Delete space"
              onClick={() => {
                setDeleting(menuSpace.id)
                setMenuFor(null)
              }}
            />
          </ListGroup>
        </Sheet>
      )}
      {deletingSpace && (
        <DeleteSpaceDialog space={deletingSpace} onClose={() => setDeleting(null)} />
      )}
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="relative h-full scale-[1.04]">
            <div className="h-full overflow-hidden rounded-2xl bg-bg-card shadow-float ring-2 ring-accent">{renderTile(dragging)}</div>
            {/* Above the finger, so it can be read while holding. */}
            <span className="absolute -top-4 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-[0.8125rem] font-semibold whitespace-nowrap text-accent-contrast shadow-card">
              <Move size={14} strokeWidth={2.4} /> Drag to move
            </span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}
