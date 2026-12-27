import { useState } from 'react'
import { Check, ChevronLeft, FileText, Lock, LockOpen, NotebookText, Pencil, UserPlus } from 'lucide-react'
import { useUpdateInitiative } from '../api/initiatives'
import { useSharing } from '../api/sharing'
import type { Initiative, Interaction, ItemList as ListLabel, Task } from '../api/types'
import { getInitiativeStyle, initiativeBadgeStyle } from '../lib/initiativeStyle'
import AddToSpace from './AddToSpace'
import BoardView from './board/BoardView'
import ExportInitiativeButton from './ExportInitiativeButton'
import Segmented from './Segmented'
import ShareSheet from './sharing/ShareSheet'
import SpacePrivacySheet from './SpacePrivacy'
import InteractionCard from './InteractionCard'
import InitiativeThings, { SectionHeader, thingCounts } from './InitiativeThings'
import { noteCounts, noteSections } from '../lib/noteSections'
import { COLUMN, COLUMN_BODY, COLUMN_EMPTY, COLUMN_FLAT } from '../lib/spaceColumn'
import { shortDate } from '../lib/dates'
import { useSectionOrder } from '../lib/useSectionOrder'

type Ini = Initiative | null

interface Props {
  // 0 = Others (notes with no initiative)
  id: number
  initiative: Ini
  notes: Interaction[]
  // The to-dos and list entries that belong to this initiative (everything that isn't a note).
  items?: Task[]
  // Labels (lists) made for this space, shown even before they hold anything.
  labels?: ListLabel[]
}

function Heading({ initiative, size = 'md' }: { initiative: Ini; size?: 'md' | 'lg' }) {
  const style = getInitiativeStyle(initiative)
  const box = size === 'lg' ? 'h-10 w-10 rounded-xl' : 'h-8 w-8 rounded-lg'
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className={`flex flex-shrink-0 items-center justify-center ${box} ${style ? '' : 'bg-bg-elevated text-text-muted'}`}
        style={style ? initiativeBadgeStyle(style.color) : undefined}
      >
        {style ? <style.Icon size={size === 'lg' ? 20 : 16} strokeWidth={2} /> : <FileText size={16} strokeWidth={2} />}
      </span>
      <span className={`truncate font-semibold tracking-tight ${size === 'lg' ? 'text-xl' : 'text-[1.0625rem]'}`}>
        {initiative?.name ?? 'Others'}
      </span>
    </span>
  )
}

// The whole space as one page, in four clearly separate parts, each with its own + and its own edit:
//   the space itself (its name; edit = rename)
//   Notes   (+ adds a note;  edit = open, change or delete the notes as written)
//   To-dos  (+ adds a to-do; edit = remove to-dos)
//   Lists   (+ starts a list, the + on a list adds to it; edit = rename / remove lists and entries)
// The Notes part shows the key points, decisions and concerns extracted from the notes when they were logged, grouped
// under each note's topic - nothing here calls an AI model.
export function InitiativeView({ initiative, notes, items = [], labels = [], onCollapse }: Props & { onCollapse?: () => void }) {
  // Space-level edit: rename. Notes-level edit: the notes as written, each one openable to change or delete.
  const [editingSpace, setEditingSpace] = useState(false)
  // The Notes part has two views: the extracted key points, and the notes exactly as written (open one to change or delete it).
  const [noteView, setNoteView] = useState<'points' | 'source'>('points')
  const updateInitiative = useUpdateInitiative()
  const { data: sharing } = useSharing()
  const members = (initiative && sharing?.spaces[initiative.id]) || []
  const [sharingOpen, setSharingOpen] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const isPrivate = initiative?.privacy === 'private'
  // The board of cards, or everything as it was: notes, to-dos and lists side by side. Remembered on this device.
  const [view, setViewState] = useState<'board' | 'all'>(() => (localStorage.getItem('confia.space-view') === 'all' ? 'all' : 'board'))
  const setView = (v: 'board' | 'all') => {
    localStorage.setItem('confia.space-view', v)
    setViewState(v)
  }
  // Tapping a key point opens the note it came from.
  const [openNoteId, setOpenNoteId] = useState<number | null>(null)
  const openNote = notes.find((n) => n.id === openNoteId) ?? null
  const style = getInitiativeStyle(initiative)
  const sections = noteSections(notes)
  const spaceName = initiative?.name ?? 'Others'
  const { order, move } = useSectionOrder(initiative?.id ?? null)

  const notesSection = (mover?: { canUp: boolean; canDown: boolean; onUp: () => void; onDown: () => void }) => (
        <section key="notes" className={COLUMN} aria-label="Notes">
    <SectionHeader
      icon={NotebookText}
      title="Notes"
      count={notes.length}
      add={<AddToSpace spaceId={initiative?.id ?? null} spaceName={spaceName} kind="note" />}
      mover={mover}
    />
    <div className={COLUMN_BODY}>
    {notes.length > 0 && (
      <Segmented
        className="mb-2.5"
        value={noteView}
        onChange={setNoteView}
        options={[
          { value: 'points', label: 'Key points' },
          { value: 'source', label: `Source notes · ${notes.length}` },
        ]}
      />
    )}
    {noteView === 'points' && (
      <div className={`rounded-2xl border border-border bg-bg-card p-4 ${COLUMN_FLAT} lg:px-2 lg:py-2 ${sections.length === 0 ? 'lg:flex lg:flex-1 lg:flex-col' : ''}`}>
        {sections.map((s, n) => (
          <div key={s.key} className={n === 0 ? '' : 'mt-3'}>
            {s.title && (
              <h3 className="mb-2 text-[0.8125rem] font-semibold uppercase tracking-wide" style={{ color: style?.color }}>
                {s.title}
              </h3>
            )}
            {s.groups.map((g) => (
              <div key={g.kind} className="mb-2.5 last:mb-0">
                {g.kind !== 'point' && (
                  <p className="mb-1 text-[0.9375rem] font-bold" style={{ color: style?.color }}>
                    {g.label}:
                  </p>
                )}
                <ul className="flex flex-col gap-1">
                  {g.items.map((it, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        onClick={() => it.noteId && setOpenNoteId(it.noteId)}
                        className="pressable flex w-full items-baseline gap-2.5 text-left text-[0.9375rem] leading-snug"
                      >
                        <span className="mt-[0.5rem] h-1.5 w-1.5 flex-shrink-0 translate-y-[-0.1rem] rounded-full bg-text-faint" />
                        <span className="min-w-0 flex-1">{it.text}</span>
                        {it.date && <span className="flex-shrink-0 text-[0.75rem] text-text-faint">{shortDate(it.date)}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
        {sections.length === 0 && (
          <p className={`${COLUMN_EMPTY} !text-[0.9375rem] !text-text-muted lg:!text-[0.875rem] lg:!text-text-faint`}>
            {notes.length === 0 ? (
              'No notes here yet - use + to write one.'
            ) : (
              <span>
                No key points were extracted from {notes.length === 1 ? 'this note' : 'these notes'}.{' '}
                <button type="button" onClick={() => setNoteView('source')} className="pressable font-medium text-accent">
                  See the notes as written
                </button>
              </span>
            )}
          </p>
        )}
      </div>
    )}
    {noteView === 'source' && notes.length > 0 && (
      <>
        <p className="mb-2 px-1 text-[0.8125rem] text-text-muted">The notes exactly as you wrote them. Tap one to read, change or delete it.</p>
        <div className="flex flex-col gap-2.5">
          {[...notes]
            .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.id - a.id)
            .map((n) => (
              <InteractionCard key={n.id} interaction={n} variant="source" />
            ))}
        </div>
      </>
    )}
    </div>
  </section>
  )

  return (
    <div>
      {/* The way back to all the spaces, where a back button is expected: top left. */}
      {onCollapse && (
        <button type="button" onClick={onCollapse} className="pressable -ml-1 mb-3 flex items-center gap-0.5 py-1 pr-3 text-[0.9375rem] font-medium text-accent">
          <ChevronLeft size={20} strokeWidth={2.2} />
          All spaces
        </button>
      )}
      {/* The space itself. */}
      <div className="mb-6 rounded-2xl border border-border bg-bg-card p-4">
        <div className="flex items-center gap-2">
          {editingSpace && initiative ? (
            <input
              defaultValue={initiative.name}
              aria-label="Space name"
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            enterKeyHint="done"
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (!name || name === initiative.name) return (e.target.value = initiative.name)
                updateInitiative.mutate(
                  { id: initiative.id, fields: { name } },
                  { onError: () => (e.target.value = initiative.name) },
                )
              }}
              className="min-w-0 flex-1 rounded-lg border border-border-strong bg-bg-card px-2 py-1.5 text-xl font-semibold tracking-tight focus:border-accent focus:outline-none"
            />
          ) : (
            <Heading initiative={initiative} size="lg" />
          )}
          <span className="ml-auto flex items-center gap-2">
            {initiative?.privacy && (
              <button type="button" onClick={() => setPrivacyOpen(true)} aria-label={isPrivate ? 'Private: no AI reads this space' : 'Privacy of this space'} className={`pressable flex h-9 w-9 items-center justify-center rounded-full ${isPrivate ? 'text-accent' : 'text-text-muted'}`}>
                {isPrivate ? <Lock size={18} strokeWidth={2} /> : <LockOpen size={18} strokeWidth={2} />}
              </button>
            )}
            {initiative && sharing?.ready && (
              <button type="button" onClick={() => setSharingOpen(true)} aria-label="Share this space" className={`pressable flex h-9 w-9 items-center justify-center rounded-full ${members.length ? 'text-accent' : 'text-text-muted'}`}>
                <UserPlus size={18} strokeWidth={2} />
              </button>
            )}
            <ExportInitiativeButton name={spaceName} notes={notes} />
            <button
              type="button"
              onClick={() => {
                if (!editingSpace) setViewState('all') // the parts being moved are on that side
                setEditingSpace((v) => !v)
              }}
              aria-label={editingSpace ? 'Done editing the space' : 'Edit this space'}
              aria-pressed={editingSpace}
              className={`pressable flex h-9 w-9 items-center justify-center rounded-full ${editingSpace ? 'bg-accent-soft text-accent' : 'text-text-muted'}`}
            >
              {editingSpace ? <Check size={18} strokeWidth={2.4} /> : <Pencil size={17} strokeWidth={2} />}
            </button>
          </span>
        </div>
        <p className="mt-2 pl-[3.125rem] text-[0.8125rem] text-text-faint">
          {editingSpace ? (initiative ? 'Rename the space, or move Notes, To-dos and Lists left and right. Tap ✓ when done.' : 'Move Notes, To-dos and Lists up and down. Tap ✓ when done.') : [notes.length ? noteCounts(notes) : '', thingCounts(items)].filter(Boolean).join(' · ') || 'Nothing yet'}
        </p>
        {isPrivate && !editingSpace && <p className="mt-1 pl-[3.125rem] text-[0.8125rem] font-medium text-accent">Private · no AI reads this</p>}
        {members.length > 0 && !editingSpace && (
          <button type="button" onClick={() => setSharingOpen(true)} className="pressable mt-1 pl-[3.125rem] text-left text-[0.8125rem] font-medium text-accent">
            Shared with {members.map((m) => m.name).join(', ')}
          </button>
        )}
      </div>


      {privacyOpen && initiative && <SpacePrivacySheet space={initiative} onClose={() => setPrivacyOpen(false)} />}
      {sharingOpen && initiative && <ShareSheet spaceId={initiative.id} spaceName={spaceName} onClose={() => setSharingOpen(false)} />}
      <Segmented
        className="mb-4 lg:max-w-sm"
        value={view}
        onChange={setView}
        options={[
          { value: 'board', label: 'Board' },
          { value: 'all', label: 'Notes, to-dos, lists' },
        ]}
      />
      {view === 'board' && <BoardView space={{ spaceId: initiative?.id ?? 0, spaceName, notes, items, lists: labels }} onShowNotes={() => setViewState('all')} />}

      {/* Notes, To-dos and Lists - each its own part, with its own + and pencil, in the order chosen while editing the space. */}
      {view === 'all' && <InitiativeThings
        items={items}
        labels={labels}
        spaceId={initiative?.id ?? null}
        spaceName={spaceName}
        order={order}
        onMove={editingSpace ? move : undefined}
        notesSection={notesSection}
        notesCount={notes.length}
      />}

      {openNote && (
        // The note's sheet floats above the page, so the card itself stays out of sight.
        <div hidden>
          <InteractionCard key={openNote.id} interaction={openNote} autoOpen onClosed={() => setOpenNoteId(null)} />
        </div>
      )}
    </div>
  )
}
