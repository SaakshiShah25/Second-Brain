import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CheckCircle2, ChevronRight, FolderInput, NotebookText, Pencil, RotateCcw, Trash2, User } from 'lucide-react'
import { useDeleteItem, useEditTask, useUpdateTaskFields, useUpdateTaskStatus } from '../api/tasks'
import { useMoveItem } from '../lib/useMoveItem'
import { useInitiatives } from '../api/initiatives'
import { useLists } from '../api/lists'
import { useAssign, useSharing } from '../api/sharing'
import type { Task } from '../api/types'
import { dueLabel, fullDate } from '../lib/dates'
import { notePoints } from '../lib/initiativeFilter'
import { isOverdue, REPEAT_OPTIONS, repeatLabel } from '../lib/items'
import { dueAndReminderSummary, reminderComing } from '../lib/dueReminder'
import { PRIORITIES, priorityOf, taskInitiativeId } from '../lib/taskOptions'
import Button from './Button'
import CategorySheet from './CategorySheet'
import DueReminderSheet from './DueReminderSheet'
import { PriorityMark, priorityOptionStyle } from './TaskOptions'
import ConfirmDialog from './ConfirmDialog'
import { linkFacts, LinkPicture, OpenLink } from './LinkCard'
import Sheet from './Sheet'
import SheetStatusClose from './SheetStatusClose'
import { toast } from './Toast'
import { Input, Label, Select, Textarea } from './fields'
import { sayError } from '../lib/plainWords'

// One item, opened from any list or from Today: what it is, where it came from, and everything
// you can do to it - tick it off, edit it (wording, date, time, repeat, list, detail), delete it.
export default function ItemSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const navigate = useNavigate()
  const { data: lists = [] } = useLists()
  const editTask = useEditTask()
  const updateStatus = useUpdateTaskStatus()
  const deleteItem = useDeleteItem()
  const updateFields = useUpdateTaskFields()
  const { move, prompt: movePrompt } = useMoveItem()
  const { data: initiatives = [] } = useInitiatives()
  const [choosingCategory, setChoosingCategory] = useState(false)
  const [choosingReminder, setChoosingReminder] = useState(false)
  const { data: sharing } = useSharing()
  const assign = useAssign()
  const priority = priorityOf(task)
  const dueSummary = dueAndReminderSummary(task)
  const categoryId = taskInitiativeId(task)
  const categoryName = categoryId === null ? 'Others' : (initiatives.find((i) => i.id === categoryId)?.name ?? 'Others')
  // Who else is in its space (empty unless it is shared).
  const others = (categoryId && sharing?.spaces[categoryId]) || []
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [form, setForm] = useState({ description: '', repeat: '', listId: '', detail: '' })
  const list = task.item_list
  const isTodo = !list

  // Priority, date, reminder and space save the moment they are tapped, and the top corner says "Saved" - so there is no
  // Save button, and nobody reaches for "Mark as completed" thinking it means "save". What the to-do was when the panel
  // opened tells whether anything has changed since.
  const signature = JSON.stringify([
    task.priority ?? 'normal', task.due_date, task.due_time, task.remind_on, task.remind_time, task.remind_before,
    task.initiative_id, task.description, task.repeat, task.list_id, task.detail,
  ])
  const [opened] = useState(signature)
  const changed = signature !== opened
  const saving = updateFields.isPending || editTask.isPending
  const failed = updateFields.isError || editTask.isError

  const done = task.status === 'done'
  function toggleDone() {
    updateStatus.mutate(
      { taskId: task.id, status: done ? 'open' : 'done', repeats: !!task.repeat },
      {
        onSuccess: () => {
          onClose()
          // A repeating item moves on to its next date, which can't simply be taken back; the rest can.
          if (task.repeat && !done) toast('Done for now - it will come back on its next date')
          else
            toast(done ? 'Reopened' : 'Marked as completed', 6000, {
              label: 'Undo',
              run: () => updateStatus.mutate({ taskId: task.id, status: done ? 'done' : 'open' }),
            })
        },
      },
    )
  }

  function startEditing() {
    setForm({
      description: task.description,
      repeat: task.repeat ?? '',
      listId: task.list_id ? String(task.list_id) : '',
      detail: task.detail ?? '',
    })
    setEditing(true)
  }

  function save() {
    editTask.mutate(
      {
        taskId: task.id,
        description: form.description.trim(),
        repeat: form.repeat || null,
        list_id: form.listId ? Number(form.listId) : null,
        detail: form.detail.trim() || null,
      },
      { onSuccess: () => setEditing(false) },
    )
  }

  const meta = [
    list ? `${list.emoji ? `${list.emoji} ` : ''}${list.name}` : 'Tasks',
    task.due_date ? `${isOverdue(task) ? 'overdue, was due' : 'due'} ${dueLabel(task.due_date, task.due_time)}` : '',
    repeatLabel(task.repeat),
    task.added_by_name ? `added by ${task.added_by_name}` : '',
  ].filter(Boolean)

  return (
    <>
      <Sheet onClose={onClose} drawer>
        <div className="mb-1 flex items-center justify-between gap-3">
          <p className="text-[0.8125rem] font-medium uppercase tracking-wide text-text-faint">{isTodo ? 'Task' : 'Item'}</p>
          <SheetStatusClose saving={saving} saved={changed} failed={failed} onClose={onClose} />
        </div>
        <p className="mb-1 text-lg leading-snug font-semibold">{task.description}</p>
        <p className="mb-4 text-[0.9375rem] text-text-muted">{meta.join(' · ')}</p>
        {task.link && (
          <div className="mb-4 flex items-center gap-3 rounded-2xl border border-border p-3">
            <LinkPicture src={task.link.image} className="h-16 w-24 flex-shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
              <p className="mb-1.5 truncate text-[0.8125rem] text-text-muted">{linkFacts(task.link)}</p>
              <OpenLink url={task.link.url} kind={task.link.kind} />
            </div>
          </div>
        )}
        {task.detail && !editing && <p className="mb-4 whitespace-pre-wrap text-[0.9375rem] leading-relaxed">{task.detail}</p>}

        {/* A list entry has neither: it is just on the list (tick it, or not). */}
        {!task.list_id && (
          <>
        {/* How much it matters, and when to be nudged - the same two for every kind of item. */}
        <p className="mb-1.5 text-[0.8125rem] font-medium text-text-muted">Priority</p>
        <div className="mb-3 flex gap-1.5" role="group" aria-label="Priority">
          {PRIORITIES.map((p) => {
            const active = priority === p.value
            return (
              <button
                key={p.value}
                type="button"
                disabled={updateFields.isPending}
                onClick={() => !active && updateFields.mutate({ taskId: task.id, fields: { priority: p.value } })}
                className="pressable flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full border text-[0.8125rem] font-semibold disabled:opacity-60"
                style={priorityOptionStyle(p.color, active)}
              >
                <PriorityMark priority={p.value} size={18} />
                {p.label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={() => setChoosingReminder(true)}
          className="pressable mb-3 flex w-full items-center gap-3 rounded-2xl border border-border bg-bg-elevated px-3.5 py-3 text-left"
        >
          <Bell size={17} strokeWidth={2} className="flex-shrink-0 text-text-muted" style={reminderComing(task) ? { color: 'var(--sb-accent)' } : undefined} fill={reminderComing(task) ? 'currentColor' : 'none'} />
          {/* Set: just the dates ("Due 16 Nov · reminder 1 day before"). Not set: the words "Due and reminder". */}
          <span className="min-w-0 flex-1 text-[0.9375rem]">
            {dueSummary ? <span className="font-medium">{dueSummary}</span> : <span className="text-text-muted">Due and reminder</span>}
          </span>
          <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
        </button>

          </>
        )}

        {isTodo && others.length > 0 && (
          <label className="mb-3 flex items-center gap-3 rounded-2xl border border-border bg-bg-elevated px-3.5 py-2">
            <User size={17} strokeWidth={2} className="flex-shrink-0 text-text-muted" />
            <span className="text-[0.9375rem] text-text-muted">Who does it</span>
            <select
              value={task.assignee ?? ''}
              disabled={assign.isPending}
              onChange={(e) => assign.mutate({ spaceId: categoryId!, taskId: task.id, who: e.target.value || null }, { onSuccess: () => toast(e.target.value ? 'The reminder goes to them now' : 'Yours again'), onError: () => toast("Couldn't save that. Please try again.") })}
              className="ml-auto min-w-0 rounded-lg bg-transparent py-1.5 text-right text-base font-medium lg:text-[0.9375rem]"
            >
              <option value="">Me</option>
              {others.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        )}

        {/* Which space it belongs to - one tap to change it. */}
        <button
          type="button"
          onClick={() => setChoosingCategory(true)}
          className="pressable mb-3 flex w-full items-center gap-3 rounded-2xl border border-border bg-bg-elevated px-3.5 py-3 text-left"
        >
          <FolderInput size={17} strokeWidth={2} className="flex-shrink-0 text-text-muted" />
          <span className="min-w-0 flex-1 text-[0.9375rem]">
            <span className="text-text-muted">Space · </span>
            <span className="font-medium">{categoryName}</span>
          </span>
          <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
        </button>

        {/* Where this item came from - tap to read (and edit) that note. */}
        {task.interaction && (
          <button
            type="button"
            onClick={() => navigate(`/notes?open=${task.interaction!.id}`)}
            className="pressable mb-4 flex w-full items-start gap-3 rounded-2xl border border-border bg-bg-elevated p-3.5 text-left"
          >
            <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-bg-card text-text-muted">
              <NotebookText size={17} strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.75rem] font-medium uppercase tracking-wide text-text-faint">
                From a note · {fullDate(task.interaction.date)}
              </span>
              <span className="mt-0.5 line-clamp-2 block text-[0.9375rem] leading-snug text-text">
                {notePoints(task.interaction.summary).join(' · ') || 'View the note'}
              </span>
              <span className="mt-1 block text-[0.8125rem] font-medium text-link">View the note</span>
            </span>
          </button>
        )}

        {editing ? (
          <div className="mb-4 flex flex-col gap-3 rounded-2xl bg-bg-elevated p-3.5">
            <div>
              <Label>{isTodo ? 'What needs doing' : 'What it is'}</Label>
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label>Repeats</Label>
                <Select value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })}>
                  <option value="">Never</option>
                  {REPEAT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>List</Label>
                <Select value={form.listId} onChange={(e) => setForm({ ...form, listId: e.target.value })}>
                  <option value="">Tasks</option>
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.emoji ? `${l.emoji} ` : ''}
                      {l.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <Label>Details (optional)</Label>
              <Textarea rows={2} value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} />
            </div>
            {editTask.isError && (
              <p className="text-[0.8125rem] text-danger">
                {sayError(editTask.error, "Couldn't save that - please try again.")}
              </p>
            )}
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button variant="primary" className="flex-1" disabled={editTask.isPending || !form.description.trim()} onClick={save}>
                {editTask.isPending ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={startEditing}
            className="pressable mb-3 flex w-full items-center gap-3 rounded-2xl border border-border bg-bg-elevated px-3.5 py-3 text-left"
          >
            <Pencil size={16} strokeWidth={2} className="flex-shrink-0 text-text-muted" />
            <span className="min-w-0 flex-1 text-[0.9375rem] text-text-muted">Edit text, repeat, list or details</span>
            <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
          </button>
        )}

        {/* While the form above is open, its own Cancel and Save are the only buttons. */}
        {!editing && (
          <div className="mt-2">
            {failed && <p className="mb-2 text-[0.8125rem] text-danger">Couldn't save that change - please try again.</p>}
            {/* Closing is the ✕ (or a tap outside); these two do something to the to-do itself. */}
            <div className="flex gap-2 border-t border-border pt-4">
              <Button className={`flex-1 ${done ? '' : '!border-success/50 !text-success'}`} disabled={updateStatus.isPending} onClick={toggleDone}>
                {done ? <RotateCcw size={16} strokeWidth={2.2} /> : <CheckCircle2 size={17} strokeWidth={2.2} />}
                {done ? 'Reopen' : task.repeat ? 'Done for now' : 'Mark as completed'}
              </Button>
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={16} strokeWidth={2} />
                Delete
              </Button>
            </div>
          </div>
        )}
      </Sheet>

      {choosingReminder && <DueReminderSheet task={task} onClose={() => setChoosingReminder(false)} />}

      {choosingCategory && (
        <CategorySheet
          title="Which space does this belong to?"
          currentId={categoryId}
          onClose={() => setChoosingCategory(false)}
          onPick={async (id) => {
            await move(task, id)
          }}
        />
      )}
      {movePrompt}

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete this ${isTodo ? 'task' : 'item'}?`}
          message="This cannot be undone."
          confirmLabel="Delete"
          busy={deleteItem.isPending}
          busyLabel="Deleting…"
          onConfirm={() =>
            deleteItem.mutate(task.id, {
              onSettled: () => {
                setConfirmDelete(false)
                onClose()
              },
            })
          }
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </>
  )
}
