import { useState } from 'react'
import { Loader2, Plus } from 'lucide-react'
import { useCreateList } from '../api/lists'
import { useCreateNote } from '../api/notes'
import { useCreateItem } from '../api/tasks'
import Button from './Button'
import Segmented from './Segmented'
import Sheet from './Sheet'
import { Input, Textarea } from './fields'
import { sayError } from '../lib/plainWords'

type Kind = 'todo' | 'list' | 'note'

const COPY: Record<Kind, { placeholder: string; hint?: string }> = {
  todo: { placeholder: 'What needs doing?', hint: 'Tap it afterwards to add a date, priority or reminder.' },
  list: { placeholder: 'Name of the list, e.g. Reading list', hint: 'Then tap the + on the list to add to it.' },
  note: { placeholder: 'Write your note' },
}

const TITLE: Record<Kind, string> = { todo: 'Add a to-do', list: 'New list', note: 'Add a note' }

// A + that adds by hand, without the chat. With `kind` it adds only that: a note (the Notes part of a space), or a
// new empty list (the Lists part) - to-dos and a list's entries have their own + beside them. Without `kind` the
// sheet lets you pick. Everything lands in this space.
export default function AddToSpace({ spaceId, spaceName, kind: fixedKind, quiet = false }: { spaceId: number | null; spaceName: string; kind?: Kind; quiet?: boolean }) {
  const [open, setOpen] = useState(false)
  const [pickedKind, setKind] = useState<Kind>('todo')
  const kind = fixedKind ?? pickedKind
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const createItem = useCreateItem()
  const createNote = useCreateNote()
  const createList = useCreateList()
  const busy = createItem.isPending || createNote.isPending || createList.isPending

  function close() {
    setOpen(false)
    setText('')
    setError('')
  }

  async function save() {
    const clean = text.trim()
    if (!clean || busy) return
    setError('')
    try {
      if (kind === 'note') await createNote.mutateAsync({ raw_text: clean, initiative_id: spaceId })
      else if (kind === 'todo') await createItem.mutateAsync({ description: clean, list_id: null, initiative_id: spaceId })
      else await createList.mutateAsync({ name: clean, initiative_id: spaceId })
      close()
    } catch (e) {
      setError(sayError(e, "Couldn't add that - please try again."))
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={fixedKind ? `${TITLE[fixedKind]} in ${spaceName}` : `Add to ${spaceName}`}
        className={`pressable flex h-9 w-9 items-center justify-center rounded-full text-accent ${quiet ? '' : 'bg-accent-soft'}`}
      >
        <Plus size={19} strokeWidth={2.4} />
      </button>
      {open && (
        <Sheet onClose={busy ? undefined : close} title={fixedKind ? `${TITLE[fixedKind]} · ${spaceName}` : `Add to ${spaceName}`}>
          {/* a real form, so the keyboard's Go / Enter key does the same as the button */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
          {!fixedKind && <Segmented
            className="mb-4"
            value={kind}
            onChange={(k) => {
              setKind(k)
              setError('')
            }}
            options={[
              { value: 'todo', label: 'To-do' },
              { value: 'list', label: 'List' },
              { value: 'note', label: 'Note' },
            ]}
          />}
          {kind === 'note' ? (
            <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={COPY[kind].placeholder} autoFocus />
          ) : (
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={COPY[kind].placeholder} enterKeyHint="done" disabled={busy} autoFocus />
          )}
          {COPY[kind].hint && <p className="mt-2 text-[0.8125rem] text-text-faint">{COPY[kind].hint}</p>}
          {error && <p className="mt-2 text-[0.8125rem] text-danger">{error}</p>}
          <Button type="submit" variant="primary" block className="mt-4" disabled={!text.trim() || busy} aria-busy={busy}>
            {busy && <Loader2 size={17} strokeWidth={2.4} className="animate-spin" aria-hidden />}
            {busy ? (kind === 'list' ? 'Creating list…' : 'Adding…') : kind === 'list' ? 'Create list' : 'Add'}
          </Button>
          </form>
        </Sheet>
      )}
    </>
  )
}
