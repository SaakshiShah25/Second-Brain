import { useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, Pencil, Search, Smartphone, X } from 'lucide-react'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import PageHeader from '../components/PageHeader'
import Sheet from '../components/Sheet'
import { Input, Label, Textarea } from '../components/fields'
import { isoLocal, shortDate } from '../lib/dates'
import { showNotice } from '../lib/errorDialog'
import { notesOf, todosOf, type PhoneItem, type PhoneSpace } from '../lib/phoneRules'
import { addPhoneItem, deletePhoneItem, deletePhoneSpace, editPhoneItem, renamePhoneSpace, usePhoneSpaces } from '../lib/phoneSpaces'
import { matchesAll, tokens } from '../lib/search'

const failed = () => showNotice('That wasn’t kept', 'It couldn’t be written on this phone.', 'Check that the phone has free space, then try again.')

// A space that exists only on this phone (lib/phoneSpaces.ts). Nothing on this page makes a request.
export default function PhoneSpacePage() {
  const { id } = useParams()
  const { spaces, status } = usePhoneSpaces()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [kind, setKind] = useState<'todo' | 'note'>('todo')
  const [text, setText] = useState('')
  const [due, setDue] = useState('')
  const [query, setQuery] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const space = spaces.find((s) => s.id === id)
  if (!space) {
    return (
      <div>
        <PageHeader title="Only on this phone" backTo="/notes" />
        <p className="text-[0.9375rem] text-text-muted">{status === 'broken' ? 'The spaces kept on this phone couldn’t be opened. Nothing was changed. Close the app and open it again.' : 'This space isn’t on this phone.'}</p>
      </div>
    )
  }
  const words = tokens(query ?? '')
  const shown = (i: PhoneItem) => !words.length || matchesAll(words, [i.text])
  const todos = todosOf(space).filter(shown)
  const notes = notesOf(space).filter(shown)
  const opened = space.items.find((i) => i.id === params.get('open'))
  const open = (item: PhoneItem | null) => setParams(item ? { open: item.id } : {}, { replace: true })

  async function add(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    try {
      await addPhoneItem(space!.id, { kind, text: text.trim(), due: kind === 'todo' && due ? due : null })
      setText('')
      setDue('')
    } catch {
      failed()
    }
  }

  return (
    <div>
      <PageHeader
        title={space.name}
        subtitle={<span className="inline-flex items-center gap-1.5"><Smartphone size={14} strokeWidth={2.1} /> Only on this phone</span>}
        backTo="/notes"
        backLabel="All spaces"
        actions={
          <>
            <button type="button" aria-label={`Search in ${space.name}`} onClick={() => setQuery(query === null ? '' : null)} className="pressable flex h-11 w-11 items-center justify-center rounded-full text-text-muted"><Search size={20} strokeWidth={2} /></button>
            <button type="button" aria-label="Rename or delete this space" onClick={() => setManaging(true)} className="pressable flex h-11 w-11 items-center justify-center rounded-full text-text-muted"><Pencil size={19} strokeWidth={2} /></button>
          </>
        }
      />
      {query !== null && (
        <div className="relative mb-4">
          <Input autoFocus type="search" value={query} placeholder={`Search in ${space.name}`} onChange={(e) => setQuery(e.target.value)} className="pr-11 [&::-webkit-search-cancel-button]:hidden" />
          <button type="button" aria-label="Close search" onClick={() => setQuery(null)} className="pressable absolute top-1/2 right-1.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-text-faint"><X size={17} strokeWidth={2} /></button>
        </div>
      )}

      <form onSubmit={add} className="mb-6 flex flex-col gap-2.5 rounded-2xl border border-border bg-bg-card p-3.5">
        <div role="radiogroup" aria-label="What to add" className="flex gap-2">
          {(['todo', 'note'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`pressable h-9 rounded-full border px-3.5 text-[0.875rem] font-medium ${kind === k ? 'border-accent bg-accent-soft text-accent' : 'border-border-strong text-text-muted'}`}>
              {k === 'todo' ? 'To-do' : 'Note'}
            </button>
          ))}
        </div>
        <Textarea rows={kind === 'note' ? 4 : 1} aria-label={kind === 'todo' ? 'New to-do' : 'New note'} value={text} maxLength={20_000} placeholder={kind === 'todo' ? 'Something to do' : 'Write anything'} onChange={(e) => setText(e.target.value)} />
        <div className="flex items-center gap-2">
          {kind === 'todo' && <Input type="date" aria-label="Date" value={due} onChange={(e) => setDue(e.target.value)} className="!w-auto !py-2" />}
          <Button type="submit" variant="primary" className="ml-auto" disabled={!text.trim()}>Add</Button>
        </div>
      </form>

      {!space.items.length && <p className="px-1 text-[0.9375rem] text-text-muted">Empty for now. What you add stays on this phone.</p>}
      {words.length > 0 && !todos.length && !notes.length && <p className="px-1 text-[0.9375rem] text-text-muted">Nothing here matches “{query}”.</p>}
      {todos.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">To-dos</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
            {todos.map((t) => (
              <li key={t.id} className="flex items-start gap-3 px-4 py-3">
                <button type="button" aria-label={t.done ? 'Reopen' : 'Mark done'} onClick={() => editPhoneItem(space.id, t.id, { done: !t.done }).catch(failed)} className="-m-3 flex-shrink-0 p-3">
                  <span className={`flex h-[1.375rem] w-[1.375rem] items-center justify-center rounded-full border-2 ${t.done ? 'border-success bg-success text-white' : 'border-text-faint'}`}>{t.done && <Check size={13} strokeWidth={3} />}</span>
                </button>
                <button type="button" onClick={() => open(t)} className="pressable min-w-0 flex-1 text-left">
                  <span className={`line-clamp-3 text-[0.9375rem] leading-snug ${t.done ? 'text-text-faint line-through' : ''}`}>{t.text}</span>
                  {t.due && !t.done && <span className={`block text-[0.8125rem] ${t.due < isoLocal(new Date()) ? 'text-danger' : 'text-text-muted'}`}>Due {shortDate(t.due)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {notes.length > 0 && (
        <section>
          <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">Notes</h2>
          <div className="flex flex-col gap-2.5">
            {notes.map((n) => (
              <button key={n.id} type="button" onClick={() => open(n)} className="pressable rounded-2xl border border-border bg-bg-card p-4 text-left">
                <span className="line-clamp-6 text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{n.text}</span>
                <span className="mt-1.5 block text-[0.8125rem] text-text-faint">{shortDate(isoLocal(new Date(n.added)))}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {opened && <ItemEditor key={opened.id} space={space} item={opened} onClose={() => open(null)} />}
      {managing && <ManageSheet space={space} onClose={() => setManaging(false)} onDeleted={() => navigate('/notes', { replace: true })} />}
    </div>
  )
}

function ItemEditor({ space, item, onClose }: { space: PhoneSpace; item: PhoneItem; onClose: () => void }) {
  const [text, setText] = useState(item.text)
  const [due, setDue] = useState(item.due ?? '')
  const [deleting, setDeleting] = useState(false)
  const act = (work: Promise<unknown>) => work.then(onClose, failed)
  if (deleting) {
    return <ConfirmDialog title={item.kind === 'todo' ? 'Delete this to-do?' : 'Delete this note?'} message="It exists only on this phone, so it can’t be brought back." confirmLabel="Delete" onCancel={() => setDeleting(false)} onConfirm={() => void act(deletePhoneItem(space.id, item.id))} />
  }
  return (
    <Sheet onClose={onClose} title={item.kind === 'todo' ? 'To-do' : 'Note'} tall={item.kind === 'note'}>
      <div className="flex flex-col gap-3.5">
        <Textarea rows={item.kind === 'note' ? 10 : 3} aria-label="Text" value={text} maxLength={20_000} onChange={(e) => setText(e.target.value)} />
        {item.kind === 'todo' && (
          <div>
            <Label>Date</Label>
            <Input type="date" aria-label="Date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
        )}
        <Button size="lg" block variant="primary" disabled={!text.trim()} onClick={() => void act(editPhoneItem(space.id, item.id, { text: text.trim(), due: due || null }))}>Save</Button>
        <Button size="lg" block variant="danger" onClick={() => setDeleting(true)}>Delete</Button>
      </div>
    </Sheet>
  )
}

function ManageSheet({ space, onClose, onDeleted }: { space: PhoneSpace; onClose: () => void; onDeleted: () => void }) {
  const [name, setName] = useState(space.name)
  const [deleting, setDeleting] = useState(false)
  if (deleting) {
    return (
      <ConfirmDialog
        title={`Delete ${space.name}?`}
        message={`${space.items.length ? `The ${space.items.length === 1 ? 'one thing' : `${space.items.length} things`} in it ${space.items.length === 1 ? 'goes' : 'go'} with it. ` : ''}It exists only on this phone, so it can’t be brought back.`}
        confirmLabel="Delete"
        onCancel={() => setDeleting(false)}
        onConfirm={() => void deletePhoneSpace(space.id).then(onDeleted, failed)}
      />
    )
  }
  return (
    <Sheet onClose={onClose} title="This space">
      <div className="flex flex-col gap-3.5">
        <div>
          <Label>Name</Label>
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <Button size="lg" block variant="primary" disabled={!name.trim()} onClick={() => void renamePhoneSpace(space.id, name.trim()).then(onClose, failed)}>Save</Button>
        <Button size="lg" block variant="danger" onClick={() => setDeleting(true)}>Delete this space</Button>
      </div>
    </Sheet>
  )
}
