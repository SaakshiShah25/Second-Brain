import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Mic, Plus } from 'lucide-react'
import { useTasks } from '../api/tasks'
import type { Initiative, Interaction } from '../api/types'
import { shortDate } from '../lib/dates'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { noteSections } from '../lib/noteSections'
import { noteHead } from '../lib/noteText'
import ExportInitiativeButton from './ExportInitiativeButton'

/** One note in a list: a space's notes and a person's look the same, and both open the note's own page. */
export function NoteRow({ title, preview, date, by, onOpen }: { title: string; preview?: string; date: string | null; by?: string | null; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="pressable block w-full min-w-0 px-4 py-3 text-left lg:hover:bg-bg-elevated">
      <span className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">{title}</span>
        <span className="flex-shrink-0 text-[0.75rem] text-text-faint">{shortDate(date)}</span>
      </span>
      {preview && <span className="mt-0.5 line-clamp-2 text-[0.875rem] leading-snug text-text-muted">{preview}</span>}
      {by && <span className="mt-0.5 block text-[0.75rem] text-text-faint">by {by}</span>}
    </button>
  )
}

export function NoteRows({ notes }: { notes: Interaction[] }) {
  const navigate = useNavigate()
  const { data } = useTasks('all')
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
      {notes.map((n) => {
        const { title, preview } = noteHead(n, data?.tasks.filter((t) => t.interaction_id === n.id))
        return (
          <li key={n.id}>
            <NoteRow title={title} preview={preview} date={n.date} by={n.added_by_name} onOpen={() => navigate(`/note/${n.id}`)} />
          </li>
        )
      })}
    </ul>
  )
}

// A space's notes: every note as a page you open and write in, or the key points of all of them on one page.
export default function SpaceNotes({ initiative, notes }: { initiative: Initiative | null; notes: Interaction[] }) {
  const navigate = useNavigate()
  const [points, setPoints] = useState(false)
  const sections = noteSections(notes)
  const color = getInitiativeStyle(initiative)?.color
  const sorted = [...notes].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.id - a.id)
  return (
    <section aria-label="Notes">
      <div className="mb-3 flex items-center gap-1">
        <button type="button" onClick={() => navigate(`/note/new?space=${initiative?.id ?? 0}`)} className="pressable flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full bg-accent-soft pr-3.5 pl-2.5 whitespace-nowrap text-[0.875rem] font-semibold text-accent">
          <Plus size={17} strokeWidth={2.3} /> New note
        </button>
        {initiative?.privacy !== 'private' && (
          <button type="button" onClick={() => navigate(`/note/new?space=${initiative?.id ?? 0}&speak=1`)} className="pressable ml-1 flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full bg-accent-soft pr-3.5 pl-2.5 whitespace-nowrap text-[0.875rem] font-semibold text-accent">
            <Mic size={16} strokeWidth={2.2} /> Speak
          </button>
        )}
        <span className="flex-1" />
        {sections.length > 0 && (
          <button type="button" aria-pressed={points} onClick={() => setPoints((v) => !v)} className={`pressable h-9 flex-shrink-0 rounded-full px-2 text-[0.875rem] font-medium whitespace-nowrap ${points ? 'bg-accent-soft text-accent' : 'text-text-muted'}`}>
            Key points
          </button>
        )}
        {notes.length > 0 && <ExportInitiativeButton name={initiative?.name ?? 'Others'} notes={notes} />}
      </div>
      {notes.length === 0 && <p className="px-1 py-6 text-center text-[0.9375rem] text-text-muted">No notes here yet.</p>}
      {!points && notes.length > 0 && <NoteRows notes={sorted} />}
      {points &&
        sections.map((s) => (
          <div key={s.key} className="mb-5">
            {s.title && <h3 className="mb-1.5 text-[0.9375rem] font-semibold">{s.title}</h3>}
            {s.groups.map((g) => (
              <div key={g.kind} className="mb-2">
                {g.kind !== 'point' && <p className="mb-1 text-[0.8125rem] font-medium" style={{ color }}>{g.label}</p>}
                <ul>
                  {g.items.map((it, i) => (
                    <li key={i}>
                      <button type="button" onClick={() => it.noteId && navigate(`/note/${it.noteId}`)} className="pressable flex w-full items-baseline gap-2.5 py-1 text-left text-[0.9375rem] leading-snug">
                        <span aria-hidden="true" className="h-1 w-1 flex-shrink-0 -translate-y-1 rounded-full bg-text-faint" />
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
    </section>
  )
}
