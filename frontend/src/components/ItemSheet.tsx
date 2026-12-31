import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CalendarDays, Check, ChevronRight, Clock, Flag, FolderInput, ListChecks, NotebookText, Repeat, Trash2, User, type LucideIcon } from 'lucide-react'
import { useDeleteItem, useEditTask, useUpdateTaskFields, useUpdateTaskStatus, type ItemEdit } from '../api/tasks'
import { useInitiatives } from '../api/initiatives'
import { useLists } from '../api/lists'
import { useSharing } from '../api/sharing'
import type { Task } from '../api/types'
import { dueLabel, shortDate, timeLabel } from '../lib/dates'
import { dueChange, momentLabel, reminderComing, reminderMoment, shiftDays, todayIso } from '../lib/dueReminder'
import { notePoints } from '../lib/initiativeFilter'
import { isOverdue, REPEAT_OPTIONS, repeatLabel } from '../lib/items'
import { sayError } from '../lib/plainWords'
import { PRIORITIES, priorityOf, taskInitiativeId, tint } from '../lib/taskOptions'
import { useMoveItem } from '../lib/useMoveItem'
import AssignSheet from './AssignSheet'
import Button from './Button'
import CategorySheet from './CategorySheet'
import ConfirmDialog from './ConfirmDialog'
import DueReminderSheet from './DueReminderSheet'
import { linkFacts, LinkPicture, OpenLink } from './LinkCard'
import Sheet from './Sheet'
import SheetStatusClose from './SheetStatusClose'
import { toast } from './Toast'

// One line of the sheet: what it is on the left, what it is set to on the right. `children` is a native picker laid over the whole
// line, so one tap opens it.
function Line({ icon: Icon, label, value, set, onClick, children }: { icon: LucideIcon; label: string; value: string; set?: boolean; onClick?: () => void; children?: ReactNode }) {
  const body = (
    <>
      <Icon size={18} strokeWidth={2} className={`flex-shrink-0 ${set ? 'text-accent' : 'text-text-faint'}`} />
      <span className="flex-shrink-0 text-[0.9375rem]">{label}</span>
      <span className={`min-w-0 flex-1 truncate text-right text-[0.9375rem] ${set ? 'font-medium' : 'text-text-faint'}`}>{value}</span>
      <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
    </>
  )
  const cls = 'relative flex min-h-12 w-full items-center gap-3 px-3.5 text-left focus-within:bg-bg-hover'
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={`${label}: ${value}`} className={`pressable ${cls}`}>
      {body}
    </button>
  ) : (
    <label className={cls}>
      {body}
      {children}
    </label>
  )
}
const OVER = 'absolute inset-0 h-full w-full cursor-pointer opacity-0'
const openPicker = (e: MouseEvent<HTMLInputElement>) => {
  try {
    e.currentTarget.showPicker?.()
  } catch {
    // the browser opens it itself
  }
}

// One item, opened from anywhere. There is no edit mode: tap the words and type, tap a day to set it, tap a line to change it.
// Everything is saved as it is changed, and the top corner says so.
export default function ItemSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const navigate = useNavigate()
  const { data: lists = [] } = useLists()
  const editTask = useEditTask()
  const updateStatus = useUpdateTaskStatus()
  const deleteItem = useDeleteItem()
  const updateFields = useUpdateTaskFields()
  const { move, prompt: movePrompt } = useMoveItem()
  const { data: initiatives = [] } = useInitiatives()
  const { data: sharing } = useSharing()
  const [open, setOpen] = useState<'space' | 'reminder' | 'assign' | 'delete' | null>(null)
  const [note, setNote] = useState('')
  const priority = priorityOf(task)
  const categoryId = taskInitiativeId(task)
  const categoryName = categoryId === null ? 'Others' : (initiatives.find((i) => i.id === categoryId)?.name ?? 'Others')
  const isTodo = !task.list_id
  const done = task.status === 'done'
  const today = todayIso()
  const time = task.due_time?.slice(0, 5) ?? ''

  const signature = JSON.stringify([
    task.priority ?? 'normal', task.due_date, task.due_time, task.remind_on, task.remind_time, task.remind_before,
    task.initiative_id, task.description, task.repeat, task.list_id, task.detail, task.assignee,
  ])
  const [opened] = useState(signature)
  const saving = updateFields.isPending || editTask.isPending
  const failed = updateFields.isError || editTask.isError

  // The words are saved when you leave the box, press return, or close the sheet any way at all.
  const [words, setWords] = useState(task.description)
  const [detail, setDetail] = useState(task.detail ?? '')
  const kept = useRef({ description: task.description, detail: task.detail ?? '' })
  const now = useRef({ words, detail })
  now.current = { words, detail }
  const saveWords = () => {
    const next = { description: now.current.words.trim() || kept.current.description, detail: now.current.detail.trim() }
    const changed = { ...(next.description !== kept.current.description ? { description: next.description } : {}), ...(next.detail !== kept.current.detail ? { detail: next.detail || null } : {}) }
    if (!Object.keys(changed).length) return
    kept.current = next
    editTask.mutate({ taskId: task.id, ...changed })
  }
  const leave = useRef(saveWords)
  leave.current = saveWords
  useEffect(() => () => leave.current(), [])

  const save = (fields: ItemEdit) => editTask.mutate({ taskId: task.id, ...fields })
  function setDue(due_date: string | null, due_time: string | null = due_date ? (task.due_time ?? null) : null) {
    const { fields, note: said } = dueChange(task, { due_date, due_time })
    setNote(said)
    save(fields)
  }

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

  const day = (label: string, date: string) => (
    <button
      key={label}
      type="button"
      aria-pressed={task.due_date === date}
      onClick={() => setDue(task.due_date === date ? null : date)}
      className={`pressable h-9 flex-shrink-0 rounded-full border px-3.5 text-[0.875rem] font-medium ${task.due_date === date ? 'border-accent bg-accent text-accent-contrast' : 'border-border-strong'}`}
    >
      {label}
    </button>
  )
  const tomorrow = shiftDays(today, 1)
  const otherDay = !!task.due_date && task.due_date !== today && task.due_date !== tomorrow
  const moment = reminderComing(task) ? reminderMoment(task) : null

  return (
    <>
      <Sheet onClose={onClose} drawer>
        <div className="mb-1 flex min-h-8 items-center justify-between gap-3">
          <p className="text-[0.8125rem] text-text-faint">{[task.item_list ? task.item_list.name : '', task.added_by_name ? `added by ${task.added_by_name}` : ''].filter(Boolean).join(' · ')}</p>
          <SheetStatusClose saving={saving} saved={signature !== opened} failed={failed} onClose={onClose} />
        </div>
        <div className="flex items-start gap-3">
          <button type="button" onClick={toggleDone} disabled={updateStatus.isPending} aria-label={done ? 'Reopen' : task.repeat ? 'Done for now' : 'Mark done'} className="pressable -m-2.5 flex-shrink-0 p-2.5">
            <span className={`mt-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 ${done ? 'border-success bg-success text-white' : 'border-text-faint'}`}>{done && <Check size={14} strokeWidth={3} />}</span>
          </button>
          <div className="min-w-0 flex-1">
            <textarea
              value={words}
              rows={1}
              maxLength={500}
              aria-label={isTodo ? 'What needs doing' : 'What it is'}
              enterKeyHint="done"
              onChange={(e) => setWords(e.target.value.replace(/\n/g, ' '))}
              onBlur={() => {
                if (!words.trim()) setWords(kept.current.description)
                saveWords()
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                e.currentTarget.blur()
              }}
              className={`[field-sizing:content] block w-full resize-none bg-transparent text-[1.1875rem] leading-snug font-semibold focus:outline-none ${done ? 'text-text-faint line-through' : ''}`}
            />
            <textarea
              value={detail}
              rows={1}
              maxLength={1000}
              aria-label="Details"
              placeholder="Add details"
              onChange={(e) => setDetail(e.target.value)}
              onBlur={saveWords}
              className="[field-sizing:content] mt-1 block w-full resize-none bg-transparent text-[0.9375rem] leading-relaxed text-text-muted placeholder:text-text-faint focus:outline-none"
            />
          </div>
        </div>

        {task.link && (
          <div className="mt-3 flex items-center gap-3 rounded-2xl border border-border p-3">
            <LinkPicture src={task.link.image} className="h-16 w-24 flex-shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
              <p className="mb-1.5 truncate text-[0.8125rem] text-text-muted">{linkFacts(task.link)}</p>
              <OpenLink url={task.link.url} kind={task.link.kind} />
            </div>
          </div>
        )}

        {isTodo && (
          <div className="no-scrollbar -mx-5 mt-4 flex gap-2 overflow-x-auto px-5" role="group" aria-label="When">
            {day('Today', today)}
            {day('Tomorrow', tomorrow)}
            <label className={`relative flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[0.875rem] font-medium focus-within:ring-2 focus-within:ring-accent/40 ${otherDay ? 'border-accent bg-accent text-accent-contrast' : 'border-border-strong'}`}>
              <CalendarDays size={15} strokeWidth={2} />
              {otherDay ? shortDate(task.due_date) : 'Pick a day'}
              <input type="date" aria-label="Due date" value={task.due_date ?? ''} onClick={openPicker} onChange={(e) => setDue(e.target.value || null)} className={OVER} />
            </label>
            {task.due_date && (
              <label className={`relative flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[0.875rem] font-medium focus-within:ring-2 focus-within:ring-accent/40 ${time ? 'border-accent bg-accent text-accent-contrast' : 'border-border-strong'}`}>
                <Clock size={15} strokeWidth={2} />
                {time ? timeLabel(time) : 'Add a time'}
                <input type="time" aria-label="Due time" value={time} onClick={openPicker} onChange={(e) => setDue(task.due_date, e.target.value || null)} className={OVER} />
              </label>
            )}
            {task.due_date && (
              <button type="button" onClick={() => setDue(null)} className="pressable h-9 flex-shrink-0 px-2 text-[0.875rem] text-text-muted">
                No date
              </button>
            )}
          </div>
        )}
        {isTodo && isOverdue(task) && <p className="mt-2 text-[0.8125rem] font-medium text-danger">Overdue since {dueLabel(task.due_date, task.due_time)}</p>}
        {note && <p className="mt-2 text-[0.8125rem] text-text-muted">{note}</p>}

        <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {isTodo && <Line icon={Bell} label="Remind me" value={moment ? momentLabel(moment) : 'No'} set={!!moment} onClick={() => setOpen('reminder')} />}
          {isTodo && (
            <div className="flex min-h-12 items-center gap-3 px-3.5">
              <Flag size={18} strokeWidth={2} className={`flex-shrink-0 ${priority === 'normal' ? 'text-text-faint' : 'text-accent'}`} />
              <span className="flex-1 text-[0.9375rem]">Priority</span>
              <div className="flex gap-1" role="group" aria-label="Priority">
                {PRIORITIES.map((p) => {
                  const active = priority === p.value
                  return (
                    <button
                      key={p.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => !active && updateFields.mutate({ taskId: task.id, fields: { priority: p.value } })}
                      className={`pressable h-8 rounded-full px-3 text-[0.8125rem] ${active ? 'font-semibold' : 'text-text-muted'}`}
                      style={active ? { background: tint(p.color, 14), color: p.color } : undefined}
                    >
                      {p.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {(isTodo || task.repeat) && (
            <Line icon={Repeat} label="Repeat" value={repeatLabel(task.repeat) || 'Never'} set={!!task.repeat}>
              <select aria-label="Repeat" value={task.repeat ?? ''} onChange={(e) => save({ repeat: (e.target.value || null) as Task['repeat'] })} className={OVER}>
                <option value="">Never</option>
                {REPEAT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </Line>
          )}
          <Line icon={FolderInput} label="Space" value={categoryName} set={categoryId !== null} onClick={() => setOpen('space')} />
          <Line icon={ListChecks} label="List" value={task.item_list?.name ?? 'To-dos'} set={!isTodo}>
            <select aria-label="List" value={task.list_id ?? ''} onChange={(e) => save({ list_id: e.target.value ? Number(e.target.value) : null })} className={OVER}>
              <option value="">To-dos</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>{l.emoji ? `${l.emoji} ` : ''}{l.name}</option>
              ))}
            </select>
          </Line>
          {isTodo && sharing?.ready && <Line icon={User} label="For" value={task.assignee ? (task.assignee_name ?? 'Someone else') : 'Me'} set={!!task.assignee} onClick={() => setOpen('assign')} />}
          {task.interaction && <Line icon={NotebookText} label="From a note" value={notePoints(task.interaction.summary).join(' · ') || 'Open it'} set onClick={() => navigate(`/note/${task.interaction!.id}`)} />}
        </div>

        {failed && <p className="mt-3 text-[0.8125rem] text-danger">{sayError(editTask.error ?? updateFields.error, "Couldn't save that change - please try again.")}</p>}
        <div className="mt-4 flex gap-2">
          <Button variant="primary" className="flex-1" disabled={updateStatus.isPending} onClick={toggleDone}>
            {done ? 'Reopen' : task.repeat ? 'Done for now' : 'Mark as done'}
          </Button>
          <Button variant="danger" aria-label="Delete" onClick={() => setOpen('delete')}>
            <Trash2 size={17} strokeWidth={2} />
          </Button>
        </div>
      </Sheet>

      {open === 'assign' && <AssignSheet task={task} onClose={() => setOpen(null)} />}
      {open === 'reminder' && <DueReminderSheet task={task} onClose={() => setOpen(null)} />}
      {open === 'space' && <CategorySheet title="Which space does this belong to?" currentId={categoryId} onClose={() => setOpen(null)} onPick={async (id) => void (await move(task, id))} />}
      {movePrompt}

      {open === 'delete' && (
        <ConfirmDialog
          title={`Delete this ${isTodo ? 'to-do' : 'item'}?`}
          message="This cannot be undone."
          confirmLabel="Delete"
          busy={deleteItem.isPending}
          busyLabel="Deleting…"
          onConfirm={() => {
            kept.current = { description: now.current.words.trim() || kept.current.description, detail: now.current.detail.trim() } // nothing left to save on the way out
            deleteItem.mutate(task.id, {
              onSettled: () => {
                setOpen(null)
                onClose()
              },
            })
          }}
          onCancel={() => setOpen(null)}
        />
      )}
    </>
  )
}
