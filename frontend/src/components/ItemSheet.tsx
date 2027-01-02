import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CalendarDays, Check, ChevronDown, ChevronRight, Clock, Flag, Link2, List, NotebookText, Pencil, Repeat, Trash2, User, X, type LucideIcon } from 'lucide-react'
import { useDeleteItem, useEditTask, useUpdateTaskFields, useUpdateTaskStatus, type ItemEdit } from '../api/tasks'
import { useInitiatives } from '../api/initiatives'
import { useLists } from '../api/lists'
import { useSharing } from '../api/sharing'
import type { Task } from '../api/types'
import { dueLabel, shortDate, timeLabel } from '../lib/dates'
import { dueChange, momentLabel, reminderComing, reminderMoment, shiftDays, todayIso } from '../lib/dueReminder'
import { isOverdue, REPEAT_OPTIONS, repeatLabel } from '../lib/items'
import { sayError } from '../lib/plainWords'
import { findUrl, isSavedLink, lift, siteOf, urlsIn } from '../lib/taskLink'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { hue } from '../lib/kinds'
import { PRIORITIES, priorityOf, taskInitiativeId, tint, type Priority } from '../lib/taskOptions'
import { useMoveItem } from '../lib/useMoveItem'
import AssignSheet from './AssignSheet'
import Button from './Button'
import CategorySheet from './CategorySheet'
import ConfirmDialog from './ConfirmDialog'
import DueReminderSheet from './DueReminderSheet'
import { Input } from './fields'
import IconTile, { KindTile, SpaceIcon } from './IconTile'
import { linkFacts, LinkPicture, OpenLink } from './LinkCard'
import LinkChip from './LinkChip'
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
// What matters most about a to-do, in its own colour right under the words: where it belongs and how important it is.
function Fact({ tile, color, label, value, onClick, children }: { tile: ReactNode; color: string; label: string; value: string; onClick?: () => void; children?: ReactNode }) {
  const body = (
    <>
      {tile}
      <span className="min-w-0 flex-1">
        <span className="block text-[0.75rem] leading-tight text-text-muted">{label}</span>
        <span className="block truncate text-[0.9375rem] leading-tight font-semibold">{value}</span>
      </span>
      <ChevronDown size={16} strokeWidth={2} className="flex-shrink-0 text-text-muted" />
    </>
  )
  const cls = 'relative flex min-h-13 min-w-0 items-center gap-2.5 rounded-2xl px-2.5 text-left focus-within:ring-2 focus-within:ring-accent/40'
  const style = { background: tint(color, 15) }
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={`${label}: ${value}. Change`} className={`pressable ${cls}`} style={style}>
      {body}
    </button>
  ) : (
    <label className={cls} style={style}>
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

// One item, opened from anywhere. "Edit" (or a tap on the words) puts the cursor in the words; tap a day to set it, tap a line to change it.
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
  const [open, setOpen] = useState<'space' | 'reminder' | 'assign' | 'delete' | 'link' | null>(null)
  const [note, setNote] = useState('')
  const [address, setAddress] = useState('')
  const priority = priorityOf(task)
  const categoryId = taskInitiativeId(task)
  const space = initiatives.find((i) => i.id === categoryId) ?? null
  const categoryName = space?.name ?? 'Others'
  const listsHere = lists.filter((l) => l.id === task.list_id || (l.initiative_id ?? null) === categoryId) // those of its own space
  const prio = PRIORITIES.find((p) => p.value === priority)!
  const isTodo = !task.list_id
  const done = task.status === 'done'
  const today = todayIso()
  const time = task.due_time?.slice(0, 5) ?? ''

  const signature = JSON.stringify([
    task.priority ?? 'normal', task.due_date, task.due_time, task.remind_on, task.remind_time, task.remind_before,
    task.initiative_id, task.description, task.repeat, task.list_id, task.detail, task.assignee, task.link?.url,
  ])
  const [opened] = useState(signature)
  const saving = updateFields.isPending || editTask.isPending
  const failed = updateFields.isError || editTask.isError

  const save = (fields: ItemEdit) => editTask.mutate({ taskId: task.id, ...fields })
  // Sent with the words: an older to-do still has its link written in them.
  const ownLink = (url = task.link && !isSavedLink(task) ? task.link.url : undefined) => (url ? { link: url } : {})
  function setLink(link: string | null) {
    setOpen(null)
    setAddress('')
    save({ description: kept.current.description, detail: kept.current.detail || null, link })
  }

  // The words are saved when you leave the box, press return, or close the sheet any way at all.
  const [words, setWords] = useState(task.description)
  const [detail, setDetail] = useState(task.detail ?? '')
  const kept = useRef({ description: task.description, detail: task.detail ?? '' })
  const now = useRef({ words, detail })
  now.current = { words, detail }
  const [editing, setEditing] = useState(false)
  const wordsBox = useRef<HTMLTextAreaElement>(null)
  function toggleEditing() {
    setEditing(!editing)
    if (editing) {
      ;(document.activeElement as HTMLElement | null)?.blur()
      if (!words.trim()) setWords(kept.current.description)
      return saveWords()
    }
    wordsBox.current?.focus()
    wordsBox.current?.setSelectionRange(words.length, words.length)
  }
  const saveWords = () => {
    const typed = { description: now.current.words.trim() || kept.current.description, detail: now.current.detail.trim() }
    if (typed.description === kept.current.description && typed.detail === kept.current.detail) return
    // A link pasted in the words or the details becomes the to-do's link.
    const found = task.link ? null : lift(typed.description, typed.detail)
    const next = found?.url ? { description: found.words, detail: found.detail ?? '' } : typed
    kept.current = next
    if (found?.url) {
      setWords(next.description)
      setDetail(next.detail)
    }
    save({ ...next, detail: next.detail || null, ...ownLink(found?.url ?? undefined) })
  }
  const leave = useRef(saveWords)
  leave.current = saveWords
  useEffect(() => () => leave.current(), [])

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
          <div
            className={`-my-1.5 min-w-0 flex-1 rounded-xl px-2 py-1.5 transition-colors ${editing ? 'bg-bg-elevated ring-1 ring-border-strong' : ''}`}
            onFocus={() => setEditing(true)}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setEditing(false)}
          >
            <textarea
              ref={wordsBox}
              value={words}
              rows={1}
              maxLength={3000}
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
              className={`[field-sizing:content] block w-full resize-none bg-transparent text-[1.125rem] leading-snug font-semibold focus:outline-none ${done ? 'text-text-faint line-through' : ''}`}
            />
            <textarea
              value={detail}
              rows={1}
              maxLength={3000}
              aria-label="Details"
              placeholder="Add details"
              onChange={(e) => setDetail(e.target.value)}
              onBlur={saveWords}
              className="[field-sizing:content] mt-1 block w-full resize-none bg-transparent text-[0.9375rem] leading-relaxed text-text-muted placeholder:text-text-faint focus:outline-none"
            />
          </div>
          <button
            type="button"
            // The press must not take the focus from the words first, or "Done" would turn back into "Edit" under the finger.
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleEditing}
            className={`pressable -mt-1 flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-medium ${editing ? 'bg-accent text-accent-contrast' : 'bg-accent-soft text-accent'}`}
          >
            {editing ? <Check size={15} strokeWidth={2.4} /> : <Pencil size={15} strokeWidth={2} />}
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>

        <div className={`mt-3.5 grid gap-2 ${isTodo ? 'grid-cols-2' : ''}`}>
          <Fact tile={<SpaceIcon space={space} size="sm" />} color={getInitiativeStyle(space)?.color ?? hue('grey')} label="Space" value={categoryName} onClick={() => setOpen('space')} />
          {isTodo && (
            <Fact tile={<IconTile icon={Flag} color={prio.color} size="sm" />} color={prio.color} label="Priority" value={prio.label}>
              <select aria-label="Priority" value={priority} onChange={(e) => updateFields.mutate({ taskId: task.id, fields: { priority: e.target.value as Priority } })} className={OVER}>
                {PRIORITIES.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </Fact>
          )}
        </div>

        {urlsIn(task.detail).map((url) => (
          <LinkChip key={url} url={url} className="mt-2 mr-2" />
        ))}
        {task.link && !isSavedLink(task) && (
          <div className="mt-3 flex items-center gap-3 rounded-2xl border border-border py-2 pr-1.5 pl-3">
            <KindTile kind="link" size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.9375rem] font-medium">{task.link.source || siteOf(task.link.url)}</span>
              <span className="block truncate text-[0.8125rem] text-text-muted">{task.link.url.replace(/^https?:\/\/(www\.)?/i, '')}</span>
            </span>
            <OpenLink url={task.link.url} />
            <button type="button" onClick={() => setLink(null)} aria-label="Remove the link" className="pressable flex h-11 w-9 flex-shrink-0 items-center justify-center text-text-faint">
              <X size={17} strokeWidth={2} />
            </button>
          </div>
        )}
        {task.link && isSavedLink(task) && (
          <div className="mt-3 flex items-center gap-3 rounded-2xl border border-border p-3">
            <LinkPicture src={task.link.image} className="h-16 w-24 flex-shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
              <p className="mb-1.5 truncate text-[0.8125rem] text-text-muted">{linkFacts(task.link)}</p>
              <OpenLink url={task.link.url} kind={task.link.kind} />
            </div>
          </div>
        )}

        {isTodo && (
          <div className="mt-4 flex min-h-8 items-center gap-2">
            <CalendarDays size={17} strokeWidth={2} className={`flex-shrink-0 ${task.due_date ? 'text-accent' : 'text-text-faint'}`} />
            <h3 className="text-[0.9375rem] font-medium">Due date</h3>
            <span className="min-w-0 flex-1 truncate text-right text-[0.875rem] text-text-muted">{task.due_date ? dueLabel(task.due_date, task.due_time) : 'None'}</span>
            {task.due_date && (
              <button type="button" onClick={() => setDue(null)} aria-label="Remove the due date" className="pressable -mr-1.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-text-faint">
                <X size={16} strokeWidth={2.2} />
              </button>
            )}
          </div>
        )}
        {isTodo && (
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Due date">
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
          </div>
        )}
        {isTodo && isOverdue(task) && <p className="mt-2 text-[0.8125rem] font-medium text-danger">Overdue since {dueLabel(task.due_date, task.due_time)}</p>}
        {note && <p className="mt-2 text-[0.8125rem] text-text-muted">{note}</p>}

        <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {isTodo && <Line icon={Bell} label="Remind me" value={moment ? momentLabel(moment) : 'No'} set={!!moment} onClick={() => setOpen('reminder')} />}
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
          {(!isTodo || listsHere.length > 0) && <Line icon={List} label={isTodo ? 'Move to a list' : 'List'} value={task.item_list?.name ?? 'None'} set={!isTodo}>
            <select aria-label="List" value={task.list_id ?? ''} onChange={(e) => save({ list_id: e.target.value ? Number(e.target.value) : null })} className={OVER}>
              <option value="">{isTodo ? 'None' : 'None: make it a to-do'}</option>
              {listsHere.map((l) => (
                <option key={l.id} value={l.id}>{l.emoji ? `${l.emoji} ` : ''}{l.name}</option>
              ))}
            </select>
          </Line>}
          {!task.link && open !== 'link' && <Line icon={Link2} label="Link" value="Add" onClick={() => setOpen('link')} />}
          {open === 'link' && (
            <form
              className="flex items-center gap-2 p-2.5"
              onSubmit={(e) => {
                e.preventDefault()
                const url = findUrl(address.trim()) ?? findUrl(`https://${address.trim()}`)
                if (url) setLink(url)
              }}
            >
              <Input autoFocus value={address} inputMode="url" enterKeyHint="done" maxLength={2000} placeholder="Paste a link" aria-label="Link" onChange={(e) => setAddress(e.target.value)} />
              <Button type="submit" variant="primary" disabled={!address.trim().includes('.')}>Add</Button>
            </form>
          )}
          {isTodo && sharing?.ready && <Line icon={User} label="Owner" value={task.assignee ? (task.assignee_name ?? 'Someone else') : 'Me'} set={!!task.assignee} onClick={() => setOpen('assign')} />}
          {task.interaction && <Line icon={NotebookText} label="From a note" value="Open" set onClick={() => navigate(`/note/${task.interaction!.id}`)} />}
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
      {open === 'space' && <CategorySheet title="Which space does this belong to?" currentId={categoryId} onClose={() => setOpen(null)} onPick={async (id, name) => void (await move(task, id, name))} />}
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
