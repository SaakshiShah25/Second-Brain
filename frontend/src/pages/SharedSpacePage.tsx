import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { LogOut, Plus, Sparkles, Trash2 } from 'lucide-react'
import { roomFile, useRoom, useRoomChanges, type Room, type RoomNote, type RoomTodo } from '../api/sharing'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import { Input, Label, Select, Textarea } from '../components/fields'
import TodayIs from '../components/TodayIs'
import PageHeader from '../components/PageHeader'
import Segmented from '../components/Segmented'
import { useSeenOpen } from '../lib/useSeenOpen'
import Celebrate from '../components/Celebrate'
import RoomTodoRow from '../components/sharing/RoomTodoRow'
import Sheet from '../components/Sheet'
import { toast } from '../components/Toast'
import { friendlyDate } from '../lib/dates'
import { openFile } from '../lib/documentShare'
import { sayError } from '../lib/plainWords'
import { KindTile, SpaceIcon } from '../components/IconTile'

type Changes = ReturnType<typeof useRoomChanges>
const CARD = 'divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card'
const HEADING = 'mb-2 px-1 text-[0.875rem] font-semibold text-text-muted'
const failed = (e: unknown) => toast(sayError(e, "That didn't work. Please try again."))

// A space someone else shared with you. Deliberately a page of its own: it shows only what api/routers/sharing.py hands out, and
// none of the ordinary parts of the app, which are all about your own account.
export default function SharedSpacePage() {
  const id = Number(useParams().spaceId)
  const navigate = useNavigate()
  const { data: room, error, refetch, isFetching } = useRoom(id)
  const changes = useRoomChanges(id)
  const [part, setPart] = useState<'todos' | 'notes' | 'files'>('todos')
  const [leaving, setLeaving] = useState(false)

  if (!room) {
    const gone = (error as { status?: number } | null)?.status === 404
    return (
      <div className="flex flex-1 flex-col">
        <PageHeader backTo="/notes" backLabel="Spaces" />
        <div className="py-8 text-center text-[0.9375rem] text-text-muted">
          <p className="mb-3">{!error ? 'Loading…' : gone ? 'You aren’t in this space any more, or it was deleted.' : 'Couldn’t load this space.'}</p>
          {error && !gone && <Button size="sm" disabled={isFetching} onClick={() => refetch()}>Try again</Button>}
        </div>
      </div>
    )
  }
  const edits = room.role === 'edit'
  return (
    <div className="flex flex-1 flex-col">
      <PageHeader backTo="/notes" backLabel="Spaces" />
      <div className="mb-4 rounded-2xl border border-border bg-bg-card p-4">
        <div className="flex items-center gap-2.5">
          <SpaceIcon space={room} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[1.125rem] leading-snug font-semibold tracking-tight">{room.name}</h1>
            <TodayIs className="block truncate text-[0.8125rem] leading-snug text-text-muted" />
          </div>
          <button type="button" onClick={() => setLeaving(true)} aria-label="Leave this space" className="pressable flex h-9 w-9 items-center justify-center rounded-full text-text-muted">
            <LogOut size={18} strokeWidth={2} />
          </button>
        </div>
        <p className="mt-2 text-[0.8125rem] leading-relaxed text-text-muted">
          {room.owner}’s space, shared with {room.people.filter((p) => p.name !== room.owner || p.id === room.you).map((p) => (p.id === room.you ? 'you' : p.name)).join(', ')}. You can {edits ? 'add and change things' : 'look and ask'}.
        </p>
      </div>
      <AskBox changes={changes} name={room.name} />
      <Segmented
        className="mb-4"
        value={part}
        onChange={setPart}
        options={[
          { value: 'todos', label: `To-dos · ${room.todos.filter((t) => !t.done && !t.list_id).length}` },
          { value: 'notes', label: `Notes · ${room.notes.length}` },
          { value: 'files', label: `Files · ${room.documents.length}` },
        ]}
      />
      {part === 'todos' && <Todos room={room} changes={changes} edits={edits} />}
      {part === 'notes' && <Notes room={room} changes={changes} edits={edits} />}
      {part === 'files' && <Files room={room} />}
      {leaving && (
        <ConfirmDialog
          title={`Leave “${room.name}”?`}
          message={`You won’t see it any more. What you added stays with the space. To come back you need a new link from ${room.owner}.`}
          confirmLabel="Leave"
          busy={changes.leave.isPending}
          busyLabel="Leaving…"
          onCancel={() => setLeaving(false)}
          onConfirm={() => changes.leave.mutate(undefined, { onSuccess: () => navigate('/notes', { replace: true }), onError: failed })}
        />
      )}
    </div>
  )
}

function AskBox({ changes, name }: { changes: Changes; name: string }) {
  const [text, setText] = useState('')
  const { ask } = changes
  return (
    <div className="mb-4">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          if (text.trim() && !ask.isPending) ask.mutate(text.trim(), { onError: failed })
        }}
        className="flex min-h-11 items-center gap-2 rounded-[1.4rem] border border-border-strong bg-bg-card pr-1.5 pl-4 shadow-card focus-within:border-accent"
      >
        <Sparkles size={17} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Ask ${name}`} aria-label={`Ask ${name}`} className="min-w-0 flex-1 bg-transparent py-2.5 text-base focus:outline-none placeholder:text-text-faint" />
        <Button type="submit" size="sm" variant="primary" disabled={!text.trim() || ask.isPending}>{ask.isPending ? 'Looking…' : 'Ask'}</Button>
      </form>
      {ask.data && !ask.isPending && (
        <div className="mt-2 rounded-2xl bg-bg-elevated p-3.5">
          <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{ask.data.answer}</p>
          <p className="mt-2 text-[0.75rem] text-text-faint">Answered from this space only.</p>
        </div>
      )}
    </div>
  )
}

function AddLine({ placeholder, busy, onAdd }: { placeholder: string; busy: boolean; onAdd: (text: string, clear: () => void) => void }) {
  const [text, setText] = useState('')
  return (
    <form
      className="mb-4 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim() && !busy) onAdd(text.trim(), () => setText(''))
      }}
    >
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} maxLength={500} />
      <Button type="submit" variant="primary" aria-label="Add" className="!w-11 flex-shrink-0 !px-0" disabled={!text.trim() || busy}><Plus size={20} strokeWidth={2.2} /></Button>
    </form>
  )
}

function Todos({ room, changes, edits }: { room: Room; changes: Changes; edits: boolean }) {
  const [openId, setOpenId] = useState<number | null>(null)
  const [where, setWhere] = useState<number | null>(null)
  const open = room.todos.find((t) => t.id === openId)
  const justDone = useSeenOpen(room.todos.map((t) => ({ id: t.id, open: !t.done }))) // these keep their place
  const groups = [{ id: null as number | null, name: 'To-dos' }, ...room.lists.map((l) => ({ id: l.id as number | null, name: `${l.emoji ? `${l.emoji} ` : ''}${l.name}` }))]
    .map((g) => ({ ...g, items: room.todos.filter((t) => t.list_id === g.id).sort((a, b) => Number(a.done && !justDone.has(a.id)) - Number(b.done && !justDone.has(b.id))) }))
  return (
    <>
      {edits && (
        <>
          {room.lists.length > 0 && (
            <Select value={where ?? ''} onChange={(e) => setWhere(e.target.value ? Number(e.target.value) : null)} aria-label="Where to add it" className="mb-2">
              {groups.map((g) => <option key={g.id ?? 0} value={g.id ?? ''}>Add to {g.name}</option>)}
            </Select>
          )}
          <AddLine placeholder={where ? 'Add to the list' : 'Add a to-do'} busy={changes.addTodo.isPending} onAdd={(text, clear) => changes.addTodo.mutate({ text, list_id: where }, { onSuccess: clear, onError: failed })} />
        </>
      )}
      {groups.filter((g) => g.items.length > 0).map((g) => (
        <section key={g.id ?? 0} className="mb-5" aria-label={g.name}>
          {groups.length > 1 && <h3 className={HEADING}>{g.name}</h3>}
          <Celebrate items={g.items} />
          <div className={CARD}>
            {g.items.map((t) => (
              <RoomTodoRow key={t.id} todo={t} canTick={edits} onTick={() => changes.changeTodo.mutate({ todoId: t.id, done: !t.done }, { onError: failed, onSuccess: () => { if (t.repeat && !t.done) toast('Done for now. It comes back on its next date.') } })} onOpen={() => setOpenId(t.id)} />
            ))}
          </div>
        </section>
      ))}
      {room.todos.length === 0 && <p className="py-8 text-center text-[0.9375rem] text-text-muted">No to-dos here yet.</p>}
      {open && <TodoSheet key={open.id} todo={open} room={room} changes={changes} edits={edits} onClose={() => setOpenId(null)} />}
    </>
  )
}

function TodoSheet({ todo, room, changes, edits, onClose }: { todo: RoomTodo; room: Room; changes: Changes; edits: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ text: todo.text, due_date: todo.due_date ?? '', due_time: todo.due_time ?? '', assignee: todo.assignee })
  const [confirming, setConfirming] = useState(false)
  if (!edits)
    return (
      <Sheet onClose={onClose} title={todo.text} drawer>
        {todo.detail && <p className="mb-3 whitespace-pre-wrap text-[0.9375rem] leading-relaxed">{todo.detail}</p>}
        <p className="text-[0.875rem] text-text-muted">Added by {todo.by}{todo.list_id ? '' : ` · owner: ${todo.for_you ? 'you' : todo.assignee_name}`}{todo.due_date ? ` · due ${friendlyDate(todo.due_date)}` : ''}</p>
        {todo.url && <a href={todo.url} target="_blank" rel="noreferrer noopener" className="mt-3 inline-block text-[0.9375rem] font-medium text-link">Open the link</a>}
      </Sheet>
    )
  return (
    <>
      <Sheet onClose={onClose} title={todo.list_id ? 'List entry' : 'To-do'} drawer>
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault()
            changes.changeTodo.mutate(
              { todoId: todo.id, text: form.text.trim(), ...(todo.list_id ? {} : { due_date: form.due_date || null, due_time: form.due_date ? form.due_time || null : null, assignee: form.assignee === todo.assignee ? undefined : form.assignee }) },
              { onSuccess: () => { toast('Saved'); onClose() }, onError: failed },
            )
          }}
        >
          <div><Label>What it is</Label><Textarea rows={2} value={form.text} maxLength={3000} onChange={(e) => setForm({ ...form, text: e.target.value })} /></div>
          {todo.detail && <p className="text-[0.875rem] leading-relaxed text-text-muted">{todo.detail}</p>}
          {todo.url && <a href={todo.url} target="_blank" rel="noreferrer noopener" className="text-[0.9375rem] font-medium text-link">Open the link</a>}
          {!todo.list_id && (
            <>
              <div>
                <Label>Owner</Label>
                <Select value={form.assignee} onChange={(e) => setForm({ ...form, assignee: e.target.value })}>
                  {room.people.map((p) => <option key={p.id} value={p.id}>{p.id === room.you ? `${p.name} (you)` : p.name}</option>)}
                </Select>
                <p className="mt-1.5 text-[0.8125rem] text-text-faint">The reminder goes to them.</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><Label>Due</Label><Input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></div>
                <div><Label>Time</Label><Input type="time" value={form.due_time} disabled={!form.due_date} onChange={(e) => setForm({ ...form, due_time: e.target.value })} /></div>
              </div>
            </>
          )}
          <Button type="submit" variant="primary" size="lg" block disabled={!form.text.trim() || changes.changeTodo.isPending}>{changes.changeTodo.isPending ? 'Saving…' : 'Save'}</Button>
        </form>
        {todo.by_you ? (
          <Button variant="danger" block className="mt-2" onClick={() => setConfirming(true)}><Trash2 size={16} strokeWidth={2} /> Delete</Button>
        ) : (
          <p className="mt-3 text-center text-[0.8125rem] text-text-faint">Added by {todo.by}. Only they or {room.owner} can delete it.</p>
        )}
      </Sheet>
      {confirming && (
        <ConfirmDialog title="Delete this?" message={`“${todo.text}” will be deleted for everyone. This cannot be undone.`} confirmLabel="Delete" busy={changes.deleteTodo.isPending} onCancel={() => setConfirming(false)}
          onConfirm={() => changes.deleteTodo.mutate(todo.id, { onSuccess: onClose, onError: failed, onSettled: () => setConfirming(false) })} />
      )}
    </>
  )
}

function Notes({ room, changes, edits }: { room: Room; changes: Changes; edits: boolean }) {
  const [text, setText] = useState('')
  const [openId, setOpenId] = useState<number | null>(null)
  const open = room.notes.find((n) => n.id === openId)
  return (
    <>
      {edits && (
        <form
          className="mb-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim() && !changes.addNote.isPending) changes.addNote.mutate(text.trim(), { onSuccess: () => setText(''), onError: failed })
          }}
        >
          <Textarea rows={2} value={text} maxLength={8000} onChange={(e) => setText(e.target.value)} placeholder="Write a note for everyone here" aria-label="Write a note for everyone here" />
          {text.trim() && <Button type="submit" variant="primary" block className="mt-2" disabled={changes.addNote.isPending}>{changes.addNote.isPending ? 'Saving…' : 'Add note'}</Button>}
        </form>
      )}
      <div className="flex flex-col gap-2.5">
        {room.notes.map((n) => (
          <button key={n.id} type="button" onClick={() => setOpenId(n.id)} className="pressable rounded-2xl border border-border bg-bg-card p-4 text-left">
            <span className="line-clamp-4 block text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{n.text}</span>
            <span className="mt-1.5 block text-[0.8125rem] text-text-muted">{friendlyDate(n.date)} · {n.by_you ? 'you' : n.by}</span>
          </button>
        ))}
      </div>
      {room.notes.length === 0 && <p className="py-8 text-center text-[0.9375rem] text-text-muted">No notes here yet.</p>}
      {open && <NoteSheet key={open.id} note={open} changes={changes} mine={edits && open.by_you} onClose={() => setOpenId(null)} />}
    </>
  )
}

function NoteSheet({ note, changes, mine, onClose }: { note: RoomNote; changes: Changes; mine: boolean; onClose: () => void }) {
  const [text, setText] = useState(note.text)
  const [confirming, setConfirming] = useState(false)
  return (
    <>
      <Sheet onClose={onClose} title={`${friendlyDate(note.date)} · ${note.by_you ? 'you' : note.by}`} drawer>
        {mine ? (
          <>
            <Textarea rows={7} value={text} maxLength={8000} onChange={(e) => setText(e.target.value)} aria-label="Your note" />
            <div className="mt-3 flex gap-2">
              <Button variant="primary" className="flex-1" disabled={!text.trim() || text === note.text || changes.changeNote.isPending} onClick={() => changes.changeNote.mutate({ noteId: note.id, text: text.trim() }, { onSuccess: () => { toast('Saved'); onClose() }, onError: failed })}>Save</Button>
              <Button variant="danger" onClick={() => setConfirming(true)}><Trash2 size={16} strokeWidth={2} /> Delete</Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{note.text}</p>
            {note.points.length > 0 && <ul className="mt-3 list-disc pl-5 text-[0.9375rem] leading-relaxed text-text-muted">{note.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
          </>
        )}
      </Sheet>
      {confirming && (
        <ConfirmDialog title="Delete this note?" message="It will be deleted for everyone. This cannot be undone." confirmLabel="Delete" busy={changes.deleteNote.isPending} onCancel={() => setConfirming(false)}
          onConfirm={() => changes.deleteNote.mutate(note.id, { onSuccess: onClose, onError: failed, onSettled: () => setConfirming(false) })} />
      )}
    </>
  )
}

function Files({ room }: { room: Room }) {
  if (!room.documents.length) return <p className="py-8 text-center text-[0.9375rem] text-text-muted">No documents are shared here.</p>
  return (
    <div className={CARD}>
      {room.documents.map((d) => (
        <button key={d.id} type="button" onClick={() => void openFile(d.title, d.mime_type, () => roomFile(room.id, d.id))} className="pressable flex w-full items-center gap-3 px-4 py-3 text-left">
          <KindTile kind="document" size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.9375rem]">{d.title}</span>
            <span className="block text-[0.8125rem] text-text-muted">{d.category}{d.expiry_date ? ` · valid till ${friendlyDate(d.expiry_date)}` : ''}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
