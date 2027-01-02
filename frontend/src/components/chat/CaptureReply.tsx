import { useState, type ReactNode } from 'react'
import { Check, ChevronRight, Flag, MapPin, Pencil, TriangleAlert } from 'lucide-react'
import { useCreateInitiative, useInitiatives } from '../../api/initiatives'
import { useUpdateInteraction } from '../../api/notes'
import { useUpdateTaskFields } from '../../api/tasks'
import type { CapturePart, CaptureSavedResult } from '../../api/types'
import { notePoints } from '../../lib/initiativeFilter'
import { getInitiativeStyle } from '../../lib/initiativeStyle'
import { hue } from '../../lib/kinds'
import { useOpenSpace } from '../../lib/useOpenSpace'
import Button from '../Button'
import Receipt, { UndoButton } from './Receipt'
import CategorySheet from '../CategorySheet'
import IconTile, { KindTile, SpaceIcon } from '../IconTile'
import { toast } from '../Toast'
import { Input } from '../fields'
import PeopleSection from './PeopleSection'
import { sayError } from '../../lib/plainWords'
import { REPLY_BUTTON } from '../../lib/replyButton'

// The reply to a logged note: ONE card, with a part per space it touched. A part starts with the space it went to, on that space's own soft
// colour and with its icon, as on the Spaces page; then what was understood, each kind under the icon it has everywhere else. Words are
// always in the normal text colour: colour is only in icons and behind the space's name.

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// What a part saved, in a few words: "Saved · 2 to-dos".
function savedWords(part: CapturePart): string {
  const entries = part.tasks_created.filter((t) => t.list_name).length
  const todos = part.tasks_created.length - entries
  const what = [part.interaction_id != null && !todos && !entries && 'note', todos && plural(todos, 'to-do', 'to-dos'), entries && plural(entries, 'list entry', 'list entries')].filter(Boolean)
  return ['Saved', ...what].join(' · ')
}

// What to tell the user after a part was filed somewhere else: where, and that its to-dos went with it.
function movedNote(name: string | null, tasks: number): string {
  const where = `Moved to ${name ?? 'Others'}`
  return tasks > 0 ? `${where}, with its ${tasks === 1 ? 'to-do' : `${tasks} to-dos`}` : where
}

// The name a part's space has now. Kept replies can hold an old one: the space was renamed since, or (before this was put right) was made
// while moving the note and never got its name written here, so the card said "Others" although the note had moved.
function usePlace(part: CapturePart) {
  const { data: initiatives } = useInitiatives()
  const space = initiatives?.find((i) => i.id === part.initiative_id)
  const name = part.initiative_id === null ? null : (space?.name ?? part.initiative_name)
  const shown = space ?? (name ? { id: part.initiative_id ?? 0, name, color: null } : null)
  const wrong = part.initiative_id !== null && part.change_note?.startsWith('Moved to Others')
  const note = wrong ? movedNote(name ?? 'its space', part.tasks_created.length) : part.change_note
  return { name, space: shown, color: getInitiativeStyle(shown)?.color ?? hue('grey'), note }
}

// Where it went. Tap the name to go there, the pencil to put it somewhere else.
function PartHead({ part, onChangeSpace }: { part: CapturePart; onChangeSpace: () => void }) {
  const openSpace = useOpenSpace()
  const { name, space, color, note } = usePlace(part)
  const said = note ?? (part.space_created ? 'New space, made for this' : null)
  return (
    <header className="flex items-center gap-2 py-2.5 pr-2.5 pl-3.5" style={{ background: `color-mix(in srgb, ${color} 15%, transparent)` }}>
      <button type="button" onClick={() => openSpace(part.initiative_id)} aria-label={`Open ${name ?? 'Others'}`} className="pressable flex min-w-0 flex-1 items-center gap-3 text-left">
        <SpaceIcon space={space} />
        <span className="min-w-0">
          <span className="flex items-center gap-1 text-[1rem] leading-tight font-semibold">
            <span className="truncate">{name ?? 'Others'}</span>
            <ChevronRight size={16} strokeWidth={2.3} className="flex-shrink-0 text-text-muted" />
          </span>
          <span className="mt-0.5 flex items-start gap-1 text-[0.8125rem] leading-snug text-text-muted">
            <Check size={13} strokeWidth={3} className="mt-[0.1875rem] flex-shrink-0 text-success" />
            {said ?? savedWords(part)}
          </span>
        </span>
      </button>
      <button type="button" onClick={onChangeSpace} aria-label="Change space" title="Change space" className="pressable flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-text-muted">
        <Pencil size={17} strokeWidth={2} />
      </button>
    </header>
  )
}

// One kind of thing in a part: its icon and name, then what was found.
function Kind({ tile, title, children }: { tile: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="px-3.5">
      <p className="mb-1.5 flex items-center gap-2 text-[0.875rem] font-semibold">
        {tile} {title}
      </p>
      {children}
    </div>
  )
}

function Lines({ items }: { items: string[] }) {
  if (items.length === 1) return <p className="text-[0.9375rem] leading-snug">{items[0]}</p>
  return (
    <div role="list" className="flex flex-col gap-1.5">
      {items.map((it, i) => (
        <div role="listitem" key={i} className="flex gap-2.5 text-[0.9375rem] leading-snug">
          <span aria-hidden="true" className="mt-[0.5rem] h-1 w-1 flex-shrink-0 rounded-full bg-text-faint" />
          <span className="min-w-0">{it}</span>
        </div>
      ))}
    </div>
  )
}

// "Make a space called <name>?" - a proposed new space is never created without the user saying yes. Until then the note sits in Others.
// Create it as proposed, rename it first, or leave the note in Others ("Not now").
function Suggestion({ part, onResolved }: { part: CapturePart; onResolved: (patch: Partial<CapturePart>) => void }) {
  const createInitiative = useCreateInitiative()
  const updateInteraction = useUpdateInteraction()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(part.suggested_initiative ?? '')
  const [error, setError] = useState('')
  const busy = createInitiative.isPending || updateInteraction.isPending

  async function create(finalName: string) {
    const clean = finalName.trim()
    if (!clean || busy) return
    setError('')
    try {
      const made = await createInitiative.mutateAsync({ name: clean })
      await updateInteraction.mutateAsync({ interactionId: part.interaction_id!, fields: { initiative_id: made.id } })
      onResolved({ initiative_id: made.id, initiative_name: made.name, suggested_initiative: null, change_note: movedNote(made.name, part.tasks_created.length) })
      toast(`Created ${made.name}`)
    } catch (e) {
      setError(sayError(e, "Couldn't create that space - please try again."))
    }
  }

  return (
    <div className="mx-3.5 rounded-xl border border-accent/40 bg-bg p-3">
      {renaming ? (
        <div className="flex flex-col gap-2.5">
          <Input autoFocus aria-label="Name of the new space" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create(name)} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRenaming(false)}>
              Back
            </Button>
            <Button size="sm" variant="primary" disabled={busy || !name.trim()} onClick={() => create(name)}>
              {busy ? 'Creating…' : 'Create'}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="flex items-center gap-2.5 text-[0.9375rem] leading-snug">
            <SpaceIcon space={{ id: 0, name: part.suggested_initiative ?? '', color: null }} size="sm" />
            <span>
              Make a space called <span className="font-semibold">{part.suggested_initiative}</span> for this?
            </span>
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => create(part.suggested_initiative ?? '')}>
              {busy ? 'Creating…' : 'Create'}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRenaming(true)}>
              Rename
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => onResolved({ suggested_initiative: null, change_note: 'Left in Others' })}>
              Not now
            </Button>
          </div>
        </>
      )}
      {error && <p className="mt-2 text-[0.8125rem] text-danger">{error}</p>}
    </div>
  )
}

// One space's share of the note. A part without a note ("add Dune to my reading list") is only its to-dos or list entries.
function Part({ part, onChange }: { part: CapturePart; onChange: (patch: Partial<CapturePart>) => void }) {
  const updateInteraction = useUpdateInteraction()
  const updateFields = useUpdateTaskFields()
  const [changing, setChanging] = useState(false)
  const isNote = part.interaction_id != null
  const points = isNote ? notePoints(part.summary) : []
  const entriesOnly = part.tasks_created.every((t) => t.list_name)
  const rows = <Receipt items={part.tasks_created} spaceId={part.initiative_id} />
  return (
    <section>
      <PartHead part={part} onChangeSpace={() => setChanging(true)} />
      <div className="flex flex-col gap-4 py-3.5 empty:hidden">
        {part.suggested_initiative && part.initiative_id === null && isNote && <Suggestion part={part} onResolved={onChange} />}
        {points.length > 0 && (
          <div className="px-3.5">
            <Lines items={points} />
          </div>
        )}
        {part.tasks_created.length > 0 &&
          (isNote ? (
            <Kind tile={<KindTile kind={entriesOnly ? 'list' : 'todo'} size="xs" />} title={entriesOnly ? 'On your lists' : 'To-dos'}>
              {rows}
            </Kind>
          ) : (
            <div className="px-3.5">{rows}</div>
          ))}
        {isNote && part.decisions.length > 0 && (
          <Kind tile={<IconTile icon={Check} color={hue('green')} size="xs" />} title="Decisions">
            <Lines items={part.decisions} />
          </Kind>
        )}
        {isNote && part.concerns.length > 0 && (
          <Kind tile={<IconTile icon={TriangleAlert} color={hue('sun')} size="xs" />} title="Concerns">
            <Lines items={part.concerns} />
          </Kind>
        )}
      </div>
      {changing && (
        <CategorySheet
          title={isNote ? 'Which space should this go in?' : 'Which space should these go in?'}
          currentId={part.initiative_id}
          onClose={() => setChanging(false)}
          onPick={async (id, name) => {
            if (id === part.initiative_id) return
            // A note moves with the to-dos it made; without a note, each of them is moved.
            if (isNote) await updateInteraction.mutateAsync({ interactionId: part.interaction_id!, fields: { initiative_id: id } })
            else await Promise.all(part.tasks_created.map((t) => updateFields.mutateAsync({ taskId: t.id, fields: { initiative_id: id } })))
            onChange({ initiative_id: id, initiative_name: name, suggested_initiative: null, change_note: isNote ? movedNote(name, part.tasks_created.length) : `Moved to ${name ?? 'Others'}` })
            toast(`Moved to ${name ?? 'Others'}`)
          }}
        />
      )}
    </section>
  )
}

export default function CaptureReply({
  result,
  onChange,
  undone,
  onUndo,
  onReport,
}: {
  result: CaptureSavedResult
  // Called with the updated reply when the user changes where a part went (so the card keeps showing the truth).
  onChange?: (result: CaptureSavedResult) => void
  // Takes back everything this capture saved; `undone` once it has.
  undone?: boolean
  onUndo?: () => Promise<void>
  // "Something wrong with this?"
  onReport?: () => void
}) {
  if (undone) return <p className="text-[0.875rem] italic text-text-muted">Undone - nothing from this was kept.</p>
  const notes = result.parts.filter((p) => p.interaction_id != null)
  const itemParts = result.parts.filter((p) => p.interaction_id == null && p.tasks_created.length > 0)
  const warnings = [...(result.date_warning ? [result.date_warning] : []), ...result.skipped_due_dates.map((d) => `Couldn't set a due date for "${d.description}" (got '${d.raw_due_date}') - saved without one.`)]
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-bg-card shadow-card">
      {[...itemParts, ...notes].map((part, i) => (
        <Part key={part.interaction_id ?? `items-${i}`} part={part} onChange={(patch) => onChange?.({ ...result, parts: result.parts.map((p) => (p === part ? { ...p, ...patch } : p)) })} />
      ))}
      <div className="flex flex-col gap-3 px-3.5 pb-3.5 empty:hidden">
        {result.people && <PeopleSection people={result.people} onChange={(people) => onChange?.({ ...result, people })} />}
        {warnings.map((w) => (
          <p key={w} className="flex items-start gap-1.5 text-[0.8125rem] text-text-muted">
            <TriangleAlert size={14} strokeWidth={2} className="mt-0.5 flex-shrink-0" /> {w}
          </p>
        ))}
        {result.maps_url && (
          <p className="flex items-center gap-1.5 text-[0.8125rem]">
            <MapPin size={14} strokeWidth={2} className="flex-shrink-0 text-text-muted" />
            <a href={result.maps_url} target="_blank" rel="noreferrer" className="text-link">
              {result.geo_address ?? 'Attached location'}
            </a>
          </p>
        )}
      </div>
      {(onUndo || onReport) && (
        <footer className="flex items-center gap-2 border-t border-border px-3.5 py-2.5">
          {onUndo && <UndoButton what={notes.length && itemParts.length ? 'the note and these' : notes.length ? 'this note' : 'these'} onUndo={onUndo} />}
          <span className="flex-1" />
          {onReport && (
            <button type="button" onClick={onReport} className={REPLY_BUTTON}>
              <Flag size={15} strokeWidth={2} /> Report
            </button>
          )}
        </footer>
      )}
    </div>
  )
}
