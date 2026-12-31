import { useEffect, useState, type ReactNode } from 'react'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Check, ListChecks, Pencil, Plus, Trash2, X, type LucideIcon } from 'lucide-react'
import { useUpdateList, useDeleteList } from '../api/lists'
import { useDeleteItem, useOrderTasks, useUpdateTaskStatus } from '../api/tasks'
import type { ItemList, Task } from '../api/types'
import { todayIso } from '../lib/items'
import { DUE_GROUPS, dueGroup, inListOrder, inOrder, moveIn } from '../lib/order'
import ConfirmDialog from './ConfirmDialog'
import DragToSpace, { Sortable } from './DragToSpace'
import ItemRow from './ItemRow'
import ItemSheet from './ItemSheet'
import AddToSpace from './AddToSpace'
import QuickAdd from './QuickAdd'
import { toast } from './Toast'

type Handlers = {
  onToggle: (t: Task) => void
  onOpen: (t: Task) => void
  onDelete?: (t: Task) => void
  onSwipeRemove?: (t: Task) => void
}

// The heading of one of the three parts of a space (Notes, To-dos, Lists): its name and count, a + that adds to THAT
// part only, and a pencil that edits THAT part only.
function SectionHeader({
  icon: Icon,
  title,
  count,
  add,
  editing,
  onEdit,
  editLabel,
}: {
  icon: LucideIcon
  title: string
  count: number
  // The + (a button, or AddToSpace's own); omit for none.
  add?: ReactNode
  // The pencil: omit all three for a part that has none (Notes shows two views instead).
  editing?: boolean
  // Omit when there is nothing to edit yet.
  onEdit?: () => void
  editLabel?: string
}) {
  return (
    <div className="mb-2 flex items-center gap-1 px-1">
      <Icon size={17} strokeWidth={2.2} className="flex-shrink-0 text-text-muted" />
      <h2 className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight">
        {title}
        <span className="font-medium text-text-faint"> · {count}</span>
      </h2>
      {/* On a laptop the pencil comes first, so every column's + sits in the same corner. */}
      {add && <span className="flex lg:order-2">{add}</span>}
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={editing ? `Done editing ${title.toLowerCase()}` : (editLabel ?? `Edit ${title.toLowerCase()}`)}
          aria-pressed={editing}
          className={`pressable flex h-9 w-9 items-center justify-center rounded-full lg:order-1 lg:h-8 lg:w-8 ${editing ? 'bg-accent-soft text-accent' : 'text-text-muted lg:hover:bg-bg-hover'}`}
        >
          {editing ? <Check size={18} strokeWidth={2.4} /> : <Pencil size={16} strokeWidth={2} />}
        </button>
      )}
    </div>
  )
}

// One list: its name (renamable while the lists are being edited), a small + that adds an entry to it - and keeps the
// box open so several can go in one after another - and its entries.
function ListBlock({
  list,
  title,
  items,
  spaceId,
  editing,
  onDeleteList,
  ...row
}: Handlers & {
  list: { id: number; name: string }
  title: string
  items: Task[]
  spaceId: number | null
  editing: boolean
  onDeleteList: () => void
}) {
  const [adding, setAdding] = useState(false)
  const updateList = useUpdateList()
  return (
    <section className="mb-4 lg:mb-2 lg:pt-1" aria-label={title}>
      <div className="mb-2 flex items-center gap-2 px-1">
        {editing ? (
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
            className="min-w-0 flex-1 rounded-lg border border-border-strong bg-bg-card px-2 py-1 text-base font-semibold focus:border-accent focus:outline-none"
          />
        ) : (
          <h3 className="min-w-0 flex-1 truncate text-[1.0625rem] font-semibold tracking-tight text-text">
            {title}
            <span className="text-[0.875rem] font-medium text-text-faint"> · {items.length}</span>
          </h3>
        )}
        {editing && (
          <button type="button" onClick={onDeleteList} aria-label={`Delete ${title}`} className="pressable flex h-8 w-8 items-center justify-center rounded-full text-text-faint hover:text-danger">
            <Trash2 size={17} strokeWidth={1.9} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          aria-label={adding ? 'Close' : `Add to ${list.name}`}
          aria-expanded={adding}
          className="pressable flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-bg-elevated text-text-muted"
        >
          {adding ? <X size={16} strokeWidth={2.2} /> : <Plus size={17} strokeWidth={2.2} />}
        </button>
      </div>
      {adding && <QuickAdd listId={list.id} initiativeId={spaceId} placeholder={`Add to ${list.name}`} autoFocus />}
      {items.length > 0 ? (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
          <SortableContext items={items.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {items.map((t) => (
            <Sortable key={t.id} task={t} group={`list${list.id}`}>
              <ItemRow task={t} compactDate onToggle={row.onToggle} onOpen={row.onOpen} onDelete={editing ? row.onDelete : undefined} onSwipeRemove={row.onSwipeRemove} swipe={false} />
            </Sortable>
          ))}
          </SortableContext>
        </div>
      ) : (
        <p className="px-1 text-[0.875rem] text-text-faint">Nothing on this list yet - tap + to add.</p>
      )}
    </section>
  )
}

const EMPTY = 'px-1 py-6 text-center text-[0.9375rem] text-text-muted'
const EDIT_HINT = 'mb-2 rounded-xl bg-accent-soft px-3 py-2 text-[0.8125rem] leading-snug text-text'

// Everything in a space that isn't a note, as two parts of its own: To-dos (one plain list, its own + and pencil) and
// Lists (any number of them, a + to start a new one - always there, even with none yet - and a pencil for the lists).
// A list entry has a tick like a to-do, but ticking it only marks it: it stays where it is (a book you've read).
export default function InitiativeThings({
  items,
  labels = [],
  spaceId = null,
  spaceName = 'this space',
  only,
}: {
  items: Task[]
  labels?: ItemList[]
  spaceId?: number | null
  spaceName?: string
  // Which part of the space is open.
  only: 'todos' | 'lists'
}) {
  const updateStatus = useUpdateTaskStatus()
  const deleteItem = useDeleteItem()
  const deleteList = useDeleteList()
  const order = useOrderTasks()
  const [openId, setOpenId] = useState<number | null>(null)
  // The to-do just added: it glows for a moment, is scrolled into view and named in a toast, so you can see where it went.
  const [flashId, setFlashId] = useState<number | null>(null)
  useEffect(() => {
    if (flashId === null) return
    const timer = window.setTimeout(() => setFlashId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [flashId])
  useEffect(() => {
    if (flashId === null) return
    document.querySelector(`[data-task-id="${flashId}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [flashId, items])
  const [editLists, setEditLists] = useState(false)
  // To-dos you just ticked stay where they were, struck through, until you swipe them away (or leave the page).
  const [justDone, setJustDone] = useState<Set<number>>(new Set())
  const [removing, setRemoving] = useState<{ id: number; name: string; count: number } | null>(null)
  const active = items.find((t) => t.id === openId) ?? null
  const todos = items.filter((t) => (t.status === 'open' || justDone.has(t.id)) && !t.list_id).sort(inOrder(todayIso()))
  const lists = new Map<number, { title: string; name: string; items: Task[] }>()
  // A list made for this space shows from the start, empty or not.
  for (const l of labels) lists.set(l.id, { title: `${l.emoji ? `${l.emoji} ` : ''}${l.name}`, name: l.name, items: [] })
  // Entries stay in the order they were added, or dragged into, ticked or not.
  for (const t of [...items].filter((x) => x.list_id).sort(inListOrder)) {
    const l = t.item_list
    const entry = lists.get(t.list_id!) ?? { title: `${l?.emoji ? `${l.emoji} ` : ''}${l?.name ?? 'List'}`, name: l?.name ?? 'list', items: [] }
    entry.items.push(t)
    lists.set(t.list_id!, entry)
  }
  const row: Handlers = {
    onToggle: (t) => {
      const finishing = t.status !== 'done'
      if (!t.repeat) setJustDone((prev) => new Set(finishing ? prev.add(t.id) : [...prev].filter((id) => id !== t.id)))
      updateStatus.mutate({ taskId: t.id, status: finishing ? 'done' : 'open', repeats: !!t.repeat })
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
              {g.title} <span className="font-medium text-text-faint tabular-nums">{g.rows.length}</span>
            </h2>
          )}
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
  const listsNode = (
  <section key="lists" aria-label="Lists">
    <SectionHeader
      icon={ListChecks}
      title="Lists"
      count={lists.size}
      add={<AddToSpace spaceId={spaceId} spaceName={spaceName} kind="list" />}
      editing={editLists}
      onEdit={lists.size ? () => setEditLists((v) => !v) : undefined}
      editLabel="Edit lists"
    />
    <div>
    {/* Said inside the panel it is about, right where the change happens. */}
    {editLists && <p className={EDIT_HINT}>Rename a list by typing over its name, or remove a list or an entry with its bin. Press ✓ when done.</p>}
    {lists.size === 0 && (
      <p className={EMPTY}>No lists yet - use + to start one (a reading list, say), then add to it as you go.</p>
    )}
    {[...lists.entries()].map(([id, l]) => (
      <ListBlock
        key={id}
        list={{ id, name: l.name }}
        title={l.title}
        items={l.items}
        spaceId={spaceId}
        editing={editLists}
        onDeleteList={() => setRemoving({ id, name: l.name, count: l.items.length })}
        {...row}
      />
    ))}
    </div>
  </section>
  )
  return (
    <DragToSpace tasks={items} onOrder={reorder}>
      <div className="mb-4">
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
