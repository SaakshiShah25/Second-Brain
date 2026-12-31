import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { useCreateItem } from '../api/tasks'
import { shiftDays, todayIso } from '../lib/dueReminder'
import { useInitiativeFilter, type FilterScope } from '../lib/initiativeFilter'
import { sayError } from '../lib/plainWords'

// The add-a-line box at the top of a list: type "Dune", press return, it's on the list.
export default function QuickAdd({
  listId,
  placeholder,
  initiativeId,
  autoFocus = false,
  filterScope = 'spaces',
  onAdded,
  dates = false,
  bare = false,
  due: always,
}: {
  listId: number | null
  placeholder: string
  // The space the new item belongs to, when the place it is added in already says (a label's block in a space).
  initiativeId?: number | null
  autoFocus?: boolean
  // Which focus applies: the Today screen has its own (lib/initiativeFilter).
  filterScope?: FilterScope
  // Told the new item's id once it is saved - so the page can show where it landed.
  onAdded?: (id: number) => void
  // Offer Today and Tomorrow while something is being typed (to-dos).
  dates?: boolean
  // Inside a card: no box of its own.
  bare?: boolean
  // What is added here is for this day.
  due?: string
}) {
  const [due, setDue] = useState<string | null>(null)
  const [text, setText] = useState('')
  // Focused in code, without letting the browser scroll anything: the box opens inside a strip with a fixed height (a space's
  // pages on a phone), and the browser's own "scroll the focused box into view" was free to shift that strip while it was still
  // growing - the box then sat out of reach and tapping it did nothing, until it was closed and opened again.
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true })
  }, [autoFocus])
  const createItem = useCreateItem()
  // With a space in focus (the chips at the foot of the screen), what you add belongs to it.
  const [focus] = useInitiativeFilter(filterScope)

  function submit(e: FormEvent) {
    e.preventDefault()
    const description = text.trim()
    if (!description || createItem.isPending) return
    createItem.mutate(
      {
        description,
        list_id: listId,
        ...(always ?? due ? { due_date: always ?? due } : {}),
        ...(initiativeId ? { initiative_id: initiativeId } : typeof focus === 'number' && focus > 0 ? { initiative_id: focus } : {}),
      },
      {
        onSuccess: (res) => {
          setText('')
          setDue(null)
          if (res?.id) onAdded?.(res.id)
        },
      },
    )
  }

  return (
    <form onSubmit={submit} className={bare ? '' : 'mb-4'}>
      <div className={`flex items-center gap-2 ${bare ? '' : 'rounded-2xl border border-border bg-bg-card px-3 py-1.5 focus-within:border-accent'}`}>
        <Plus size={19} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="done"
          className="min-w-0 flex-1 bg-transparent py-2 text-base text-text placeholder:text-text-faint focus:outline-none"
        />
        {text.trim() && (
          <button type="submit" disabled={createItem.isPending} className="pressable flex-shrink-0 text-[0.9375rem] font-medium text-link">
            {createItem.isPending ? 'Adding…' : 'Add'}
          </button>
        )}
      </div>
      {dates && text.trim() && (
        <div className="mt-1.5 flex gap-2 pl-1">
          {[{ label: 'Today', date: todayIso() }, { label: 'Tomorrow', date: shiftDays(todayIso(), 1) }].map((d) => (
            <button key={d.label} type="button" aria-pressed={due === d.date} onMouseDown={(e) => e.preventDefault()} onClick={() => setDue(due === d.date ? null : d.date)} className={`pressable h-8 rounded-full border px-3 text-[0.8125rem] font-medium ${due === d.date ? 'border-accent bg-accent text-accent-contrast' : 'border-border-strong text-text-muted'}`}>
              {d.label}
            </button>
          ))}
        </div>
      )}
      {createItem.isError && (
        <p className="mt-1.5 px-1 text-[0.8125rem] text-danger">
          {sayError(createItem.error, "Couldn't add that - please try again.")}
        </p>
      )}
    </form>
  )
}
