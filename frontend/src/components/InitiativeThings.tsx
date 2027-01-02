import { useEffect, useState } from 'react'
import { useNavigationType } from 'react-router-dom'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Check, ChevronDown, Pencil, Trash2 } from 'lucide-react'
import { useUpdateList, useDeleteList } from '../api/lists'
import { useDeleteItem, useOrderTasks, useUpdateTaskStatus } from '../api/tasks'
import type { ItemList, Task } from '../api/types'
import { todayIso } from '../lib/items'
import { DUE_GROUPS, dueGroup, inListOrder, inOrder, moveIn } from '../lib/order'
import { useSeenOpen } from '../lib/useSeenOpen'
import Celebrate from './Celebrate'
import ConfirmDialog from './ConfirmDialog'
import DragToSpace, { Sortable } from './DragToSpace'
import ItemRow from './ItemRow'
import ItemSheet from './ItemSheet'
import AddToSpace from './AddToSpace'
import QuickAdd from './QuickAdd'
import { toast } from './Toast'
import { KindTile } from './IconTile'
import { useKept } from '../lib/useTrail'

type Handlers = {
  onToggle: (t: Task) => void
  onOpen: (t: Task) => void
  onDelete?: (t: Task) => void
  onSwipeRemove?: (t: Task) => void
}

const doneOf = (tasks: Task[]) => tasks.map((t) => ({ id: t.id, done: t.status === 'done' }))

// How far a list is, told apart at a glance: a green tick when all of it is done, a ring that fills up while it is being worked through,
// and only a quiet word when there is nothing on it.
function ListState({ left, done }: { left: number; done: number }) {
  if (!left && !done) return <span className="flex-shrink-0 text-[0.8125rem] text-text-faint">Empty</span>
  if (!left) {
    return (
      <span className="flex flex-shrink-0 items-center gap-1 rounded-full bg-success/15 py-0.5 pr-2.5 pl-1.5 text-[0.8125rem] font-semibold text-success">
        <Check size={14} strokeWidth={3} /> All done
      </span>
    )
  }
  const round = 2 * Math.PI * 6
  return (
    <span className="flex flex-shrink-0 items-center gap-1.5 text-[0.8125rem] font-medium text-text tabular-nums">
      <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90" aria-hidden="true">
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" className="stroke-border-strong" />
        {done > 0 && <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" strokeLinecap="round" stroke="var(--sb-success)" strokeDasharray={`${(round * done) / (done + left)} ${round}`} />}
      </svg>
      {done ? `${left} left` : `${left} ${left === 1 ? 'item' : 'items'}`}
    </span>
  )
}

// One list: its name (renamable while the lists are being edited), a small + that adds an entry to it - and keeps the
// box open so several can go in one after another - and its entries.
function ListBlock({
  list,
  items,
  spaceId,
  editing,
  onDeleteList,
  startOpen,
  flashId,
  ...row
}: Handlers & {
  list: { id: number; name: string }
  items: Task[]
  spaceId: number | null
  editing: boolean
  onDeleteList: () => void
  startOpen: boolean
  flashId: number | null
}) {
  // Closed until it is tapped: a space with ten lists is ten lines, not a wall of entries.
  const [open, setOpen] = useKept(`list${list.id}`, startOpen)
  useEffect(() => {
    if (startOpen) setOpen(true) // its entries may arrive after the list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startOpen])
  const updateList = useUpdateList()
  const left = items.filter((t) => t.status === 'open').length
  const done = items.length - left
  return (
    <section aria-label={list.name}>
      <Celebrate items={doneOf(items)} />
      <div className="flex min-h-12 items-center gap-1 pr-2 pl-3.5">
        {editing ? (
          <>
            <input
              defaultValue={list.name}
              aria-label={`Rename ${list.name}`}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              enterKeyHint="done"
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (!name || name === list.name) return (e.target.value = list.name)
                updateList.mutate({ listId: list.id, name }, { onError: () => (e.target.value = list.name) })
              }}
              className="min-w-0 flex-1 rounded-lg border border-border-strong bg-bg-card px-2 py-1 text-[0.9375rem] font-medium focus:border-accent focus:outline-none"
            />
            <button type="button" onClick={onDeleteList} aria-label={`Delete ${list.name}`} className="pressable flex h-10 w-9 items-center justify-center rounded-full text-text-faint hover:text-danger">
              <Trash2 size={17} strokeWidth={1.9} />
            </button>
          </>
        ) : null}
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={editing ? `Open ${list.name}` : undefined} className={`pressable flex min-h-12 min-w-0 items-center gap-2 pr-1.5 text-left ${editing ? '' : 'flex-1'}`}>
          {!editing && (
            <>
              <h3 className={`min-w-0 flex-1 truncate text-[0.9375rem] ${open ? 'font-semibold' : 'font-medium'} ${items.length && left === 0 ? 'text-text-muted' : ''}`}>{list.name}</h3>
              <ListState left={left} done={done} />
            </>
          )}
          <ChevronDown size={18} strokeWidth={2} className={`flex-shrink-0 text-text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {open && (
        <div className="border-t border-border bg-bg-elevated/50">
          <div className="divide-y divide-border">
            <SortableContext items={items.map((t) => t.id)} strategy={verticalListSortingStrategy}>
            {items.map((t) => (
              <Sortable key={t.id} task={t} group={`list${list.id}`} flash={t.id === flashId}>
                <ItemRow task={t} compactDate onToggle={row.onToggle} onOpen={row.onOpen} onDelete={editing ? row.onDelete : undefined} onSwipeRemove={row.onSwipeRemove} swipe={false} />
              </Sortable>
            ))}
            </SortableContext>
          </div>
          <div className={`px-3.5 py-1 ${items.length ? 'border-t border-border' : ''}`}>
            <QuickAdd bare listId={list.id} initiativeId={spaceId} placeholder={`Add to ${list.name}`} />
          </div>
        </div>
      )}
    </section>
  )
}

const EMPTY = 'px-1 py-6 text-center text-[0.9375rem] text-text-muted'
const SHORT = 5 // how many lists a space's page shows before "Show all"

// Everything in a space that isn't a note, as two parts of its own: To-dos (one plain list, its own + and pencil) and
// Lists (any number of them, a + to start a new one - always there, even with none yet - and a pencil for the lists).
// A list entry has a tick like a to-do, but ticking it only marks it: it stays where it is (a book you've read).
export default function InitiativeThings({
  items,
  labels = [],
  spaceId = null,
  spaceName = 'this space',
  only,
  at,
  short = false,
}: {
  items: Task[]
  labels?: ItemList[]
  spaceId?: number | null
  spaceName?: string
  // Which part of the space is open.
  only: 'todos' | 'lists'
  // The one thing to show: scrolled to, glowing, its list open.
  at?: number
  // On the space's own page: only the first few lists, with a way to see all of them.
  short?: boolean
}) {
  const updateStatus = useUpdateTaskStatus()
  const deleteItem = useDeleteItem()
  const deleteList = useDeleteList()
  const order = useOrderTasks()
  const [openId, setOpenId] = useState<number | null>(null)
  // The to-do just added: it glows for a moment, is scrolled into view and named in a toast, so you can see where it went.
  // So does the one tapped somewhere else (a chat answer, the search), which is why this part was opened (not when coming back to it).
  const shownNow = useNavigationType() === 'POP' ? undefined : at
  const [flashId, setFlashId] = useState<number | null>(shownNow ?? null)
  const openList = items.find((t) => t.id === shownNow)?.list_id
  useEffect(() => {
    if (flashId === null) return
    const timer = window.setTimeout(() => setFlashId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [flashId])
  useEffect(() => {
    if (flashId === null) return
    document.querySelector(`[data-task-id="${flashId}"]`)?.scrollIntoView({ block: flashId === at ? 'center' : 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [flashId, items, at])
  const [editLists, setEditLists] = useState(false)
  const [allLists, setAllLists] = useState(false)
  // To-dos you just ticked stay where they were, struck through, until you swipe them away (or leave the page).
  const justDone = useSeenOpen(items.map((t) => ({ id: t.id, open: t.status === 'open' })))
  const [removing, setRemoving] = useState<{ id: number; name: string; count: number } | null>(null)
  const active = items.find((t) => t.id === openId) ?? null
  const todos = items.filter((t) => (t.status === 'open' || justDone.has(t.id)) && !t.list_id).sort(inOrder(todayIso()))
  const lists = new Map<number, { name: string; items: Task[] }>()
  // A list made for this space shows from the start, empty or not.
  for (const l of labels) lists.set(l.id, { name: l.name, items: [] })
  // Entries stay in the order they were added, or dragged into, ticked or not.
  for (const t of [...items].filter((x) => x.list_id).sort(inListOrder)) {
    const l = t.item_list
    const entry = lists.get(t.list_id!) ?? { name: l?.name ?? 'List', items: [] }
    entry.items.push(t)
    lists.set(t.list_id!, entry)
  }
  const row: Handlers = {
    onToggle: (t) => {
      updateStatus.mutate({ taskId: t.id, status: t.status === 'done' ? 'open' : 'done', repeats: !!t.repeat })
    },
    onOpen: (t) => setOpenId(t.id),
    onDelete: (t) => deleteItem.mutate(t.id),
    onSwipeRemove: (t) => deleteItem.mutate(t.id),
  }
  const today = todayIso()
  const filled = DUE_GROUPS.map((title, n) => ({ title, rows: todos.filter((t) => dueGroup(t, today) === n) })).filter((g) => g.rows.length)
  function reorder(moved: Task, over: number) {
    const beside = moved.list_id ? (lists.get(moved.list_id)?.items ?? []) : todos.filter((t) => dueGroup(t, today) === dueGroup(moved, today))
    order.mutate(moveIn(beside.map((t) => t.id), moved.id, over))
  }
  const todosNode = (
    <section key="todos" aria-label="To-dos">
      <QuickAdd
        listId={null}
        initiativeId={spaceId}
        placeholder="Add a to-do"
        dates
        onAdded={(id) => {
          setFlashId(id)
          toast(`Added to ${spaceName}`)
        }}
      />
      {filled.map((g) => (
        <div key={g.title} className="mb-5">
          {!(filled.length === 1 && g.title === 'No date') && (
            <h2 className={`mb-1.5 px-1 text-[0.875rem] font-semibold ${g.title === 'Overdue' ? 'text-danger' : 'text-text-muted'}`}>
              {g.title} <span className="font-medium text-text-faint tabular-nums">{g.rows.filter((t) => t.status === 'open').length || 'done'}</span>
            </h2>
          )}
          <Celebrate items={doneOf(g.rows)} />
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
            <SortableContext items={g.rows.map((t) => t.id)} strategy={verticalListSortingStrategy}>
            {g.rows.map((t) => (
              <Sortable key={t.id} task={t} group={g.title} flash={t.id === flashId}>
                <ItemRow task={t} compactDate onToggle={row.onToggle} onOpen={row.onOpen} onSwipeRemove={row.onSwipeRemove} swipe={false} />
              </Sortable>
            ))}
            </SortableContext>
          </div>
        </div>
      ))}
      {todos.length === 0 && <p className={EMPTY}>Nothing to do here.</p>}
      {filled.some((g) => g.rows.length > 1) && <p className="px-1 text-[0.8125rem] text-text-faint">Hold a to-do and drag it to change the order.</p>}
    </section>
  )
  const rows = [...lists.entries()]
  const shown = short && !allLists && !editLists && !openList && rows.length > SHORT + 1 ? rows.slice(0, SHORT) : rows
  const listsNode = (
    <section key="lists" aria-label="Lists" className="overflow-hidden rounded-2xl border border-border bg-bg-card">
      <div className="flex min-h-12 items-center gap-2 pr-2 pl-3.5">
        <KindTile kind="list" size="xs" />
        <h2 className="min-w-0 flex-1 truncate text-[0.875rem] font-semibold">
          {rows.length ? `${rows.length} ${rows.length === 1 ? 'list' : 'lists'}` : 'Lists'}
        </h2>
        {rows.length > 0 && (
          <button type="button" onClick={() => setEditLists((v) => !v)} aria-label={editLists ? 'Finish editing lists' : 'Edit lists'} aria-pressed={editLists} className={`pressable flex h-9 w-9 items-center justify-center rounded-full ${editLists ? 'bg-accent text-accent-contrast' : 'text-text-muted'}`}>
            {editLists ? <Check size={18} strokeWidth={2.4} /> : <Pencil size={16} strokeWidth={2} />}
          </button>
        )}
        <AddToSpace spaceId={spaceId} spaceName={spaceName} kind="list" quiet />
      </div>
      {/* Said inside the panel it is about, right where the change happens. */}
      {editLists && <p className="border-t border-border bg-accent-soft px-3.5 py-2 text-[0.8125rem] leading-snug">Type over a name to rename the list, or remove it with its bin. Press ✓ when done.</p>}
      {rows.length === 0 && <p className="border-t border-border px-3.5 py-3 text-[0.875rem] text-text-muted">No lists yet. Tap + to start one, a reading list say.</p>}
      <div className="divide-y divide-border border-t border-border empty:hidden">
        {shown.map(([id, l]) => (
          <ListBlock key={id} startOpen={id === openList} flashId={flashId} list={{ id, name: l.name }} items={l.items} spaceId={spaceId} editing={editLists} onDeleteList={() => setRemoving({ id, name: l.name, count: l.items.length })} {...row} />
        ))}
        {shown.length < rows.length && (
          <button type="button" onClick={() => setAllLists(true)} className="pressable flex min-h-12 w-full items-center px-3.5 text-[0.875rem] font-medium text-accent">
            Show all {rows.length} lists
          </button>
        )}
      </div>
    </section>
  )
  return (
    <DragToSpace tasks={items} onOrder={reorder}>
      <div className={short ? '' : 'mb-4'}>
        {only === 'todos' ? todosNode : listsNode}
        {active && <ItemSheet task={active} onClose={() => setOpenId(null)} />}
        {removing && (
          <ConfirmDialog
            title={`Delete ${removing.name}?`}
            message={removing.count ? `This also deletes its ${removing.count} ${removing.count === 1 ? 'entry' : 'entries'}.` : 'It has nothing on it.'}
            confirmLabel="Delete"
            busy={deleteList.isPending}
            onCancel={() => setRemoving(null)}
            onConfirm={() => deleteList.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
          />
        )}
      </div>
    </DragToSpace>
  )
}
