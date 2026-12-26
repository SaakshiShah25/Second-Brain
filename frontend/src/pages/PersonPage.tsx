import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarHeart, ChevronRight, Pencil, X } from 'lucide-react'
import {
  useAddFact,
  useDeleteFact,
  useEditFact,
  useMergePerson,
  usePeople,
  usePerson,
  useRemovePerson,
  useUnlinkPerson,
  useUpdatePerson,
} from '../api/people'
import { useNotes } from '../api/notes'
import { useUpdateTaskStatus } from '../api/tasks'
import type { PersonRow } from '../api/types'
import { dueLabel, friendlyDate, midSentence } from '../lib/dates'
import { notePoints } from '../lib/initiativeFilter'
import { itemPath } from '../lib/items'
import { noteItems } from '../lib/noteSections'
import Avatar from '../components/Avatar'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import EmptyState from '../components/EmptyState'
import InteractionCard from '../components/InteractionCard'
import PageHeader from '../components/PageHeader'
import Sheet from '../components/Sheet'
import { toast } from '../components/Toast'
import { Input, Label } from '../components/fields'

// One person: what is remembered about them, their dates, what you owe each other and the notes they are in.

// "since 2019" / "since Mar 2026" from the day a fact became true (the day is only a placeholder when the note gave a year)
function factSince(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`)
  return iso.slice(5, 7) === '01' && iso.slice(8, 10) === '01' ? String(d.getFullYear()) : d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-text-muted">{title}</h2>
      {children}
    </section>
  )
}

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="pressable flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-text-faint">
      <X size={16} strokeWidth={2.2} />
    </button>
  )
}

function EditPerson({ person, onClose }: { person: PersonRow; onClose: () => void }) {
  const update = useUpdatePerson()
  const [form, setForm] = useState({ name: person.name, relation: person.relation, role: person.role, company: person.company })
  const [error, setError] = useState('')
  const field = (key: keyof typeof form, label: string, max: number) => (
    <div>
      <Label>{label}</Label>
      <Input value={form[key]} maxLength={max} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  )
  return (
    <Sheet onClose={onClose} title="Edit person">
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault()
          setError('')
          try {
            await update.mutateAsync({ id: person.id, ...form })
            onClose()
          } catch (err) {
            setError(err instanceof Error ? err.message : "Couldn't save that - please try again.")
          }
        }}
      >
        {field('name', 'Name', 60)}
        {field('relation', 'How you know them', 40)}
        {field('role', 'Role', 80)}
        {field('company', 'Company', 80)}
        {error && <p className="text-[0.8125rem] text-danger">{error}</p>}
        <Button type="submit" size="lg" block variant="primary" disabled={!form.name.trim() || update.isPending}>
          {update.isPending ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </Sheet>
  )
}

// "These two are the same person": everything here moves to the one picked.
function Merge({ person, onClose }: { person: PersonRow; onClose: () => void }) {
  const { data } = usePeople()
  const merge = useMergePerson()
  const navigate = useNavigate()
  const [into, setInto] = useState<PersonRow | null>(null)
  const others = (data?.people ?? []).filter((p) => p.id !== person.id)
  if (into) {
    return (
      <ConfirmDialog
        title={`Merge ${person.name} into ${into.name}?`}
        message={`${person.name}'s notes, to-dos and facts move to ${into.name}. This can't be undone.`}
        confirmLabel="Merge"
        tone="primary"
        busy={merge.isPending}
        onCancel={() => setInto(null)}
        onConfirm={async () => {
          await merge.mutateAsync({ id: person.id, into: into.id })
          toast(`Merged into ${into.name}`)
          navigate(`/people/${into.id}`, { replace: true })
          onClose()
        }}
      />
    )
  }
  return (
    <Sheet onClose={onClose} title={`${person.name} is the same person as…`}>
      {others.length === 0 && <p className="py-4 text-text-muted">There's nobody else to merge with.</p>}
      <div className="flex flex-col gap-1.5">
        {others.map((p) => (
          <Button key={p.id} block className="!justify-start" onClick={() => setInto(p)}>
            <Avatar id={p.id} name={p.name} size="sm" />
            <span className="truncate">{p.name}</span>
          </Button>
        ))}
      </div>
    </Sheet>
  )
}

export default function PersonPage() {
  const id = Number(useParams().personId)
  const navigate = useNavigate()
  const { data, isLoading, isError } = usePerson(id)
  const addFact = useAddFact()
  const deleteFact = useDeleteFact()
  const editFact = useEditFact()
  const [editingFact, setEditingFact] = useState<{ id: number; text: string } | null>(null)
  const unlink = useUnlinkPerson()
  const remove = useRemovePerson()
  const setStatus = useUpdateTaskStatus()
  const queryClient = useQueryClient()
  const { data: allNotes } = useNotes()
  const [noteId, setNoteId] = useState<number | null>(null)
  const openNote = allNotes?.find((n) => n.id === noteId) ?? null
  const [fact, setFact] = useState('')
  const [dialog, setDialog] = useState<'edit' | 'merge' | 'remove' | null>(null)

  if (!data) {
    return (
      <div>
        <PageHeader backTo="/people" backLabel="People" />
        {isLoading && <p className="py-8 text-center text-text-muted">Loading…</p>}
        {isError && <EmptyState title="Not found" body="That person isn't here any more." to="/people" cta="See your people" />}
      </div>
    )
  }

  const { person } = data
  const open = data.tasks.filter((t) => t.status === 'open')
  // a birthday or anniversary that is a remembered fact already shows there (and can be edited); only other yearly reminders are listed here
  const factReminders = new Set(data.facts.map((f) => f.task_id).filter((x) => x != null))
  const reminders = data.dates.filter((d) => d.task_id != null && !d.from_fact && !factReminders.has(d.task_id))
  const about = [person.relation, person.role, person.company].filter(Boolean).join(' · ')
  const subtitle = [about, data.last_noted ? `Last noted ${midSentence(friendlyDate(data.last_noted))}` : ''].filter(Boolean).join(' · ')

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={person.name}
        subtitle={subtitle || undefined}
        backTo="/people"
        backLabel="People"
        actions={
          <Button size="sm" onClick={() => setDialog('edit')}>
            <Pencil size={14} strokeWidth={2.2} /> Edit
          </Button>
        }
      />

      <Section title="Remembered">
        {data.facts.length > 0 && (
          <ul className="mb-2 divide-y divide-border rounded-2xl border border-border bg-bg-card">
            {data.facts.map((f) => (
              <li key={f.id} className="flex items-center gap-2 py-1.5 pl-3.5 pr-1.5">
                {editingFact?.id === f.id ? (
                  <form
                    className="flex min-w-0 flex-1 items-center gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      const text = editingFact.text.trim()
                      if (!text || editFact.isPending) return
                      if (text !== f.text) await editFact.mutateAsync({ id: f.id, text })
                      setEditingFact(null)
                    }}
                  >
                    <Input autoFocus value={editingFact.text} maxLength={200} aria-label="Edit what is remembered" onChange={(e) => setEditingFact({ id: f.id, text: e.target.value })} />
                    <Button type="submit" disabled={!editingFact.text.trim() || editFact.isPending}>Save</Button>
                    <button type="button" onClick={() => setEditingFact(null)} className="pressable flex-shrink-0 px-1 text-[0.8125rem] font-medium text-text-muted">Cancel</button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 py-1 text-[0.9375rem] leading-snug">
                      {f.text}
                      {f.since && <span className="ml-1.5 text-[0.75rem] text-text-faint">since {factSince(f.since)}</span>}
                    </span>
                    <button type="button" aria-label="Edit this" title="Edit this" onClick={() => setEditingFact({ id: f.id, text: f.text })} className="pressable flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-text-faint">
                      <Pencil size={15} strokeWidth={2.2} />
                    </button>
                    <Remove label="Forget this" onClick={() => deleteFact.mutate(f.id)} />
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!fact.trim() || addFact.isPending) return
            await addFact.mutateAsync({ id, text: fact.trim() })
            setFact('')
          }}
        >
          <Input value={fact} maxLength={200} placeholder="Add something to remember" onChange={(e) => setFact(e.target.value)} />
          <Button type="submit" disabled={!fact.trim() || addFact.isPending}>
            Add
          </Button>
        </form>
      </Section>

      {data.history?.length > 0 && (
        <Section title="Earlier">
          <ul className="divide-y divide-border rounded-2xl border border-border bg-bg-card">
            {data.history.map((f) => (
              <li key={f.id} className="flex items-center gap-2 py-1.5 pl-3.5 pr-1.5 text-text-muted">
                <span className="min-w-0 flex-1 py-1 text-[0.9375rem] leading-snug">
                  {f.text}
                  {f.until && <span className="ml-1.5 text-[0.75rem] text-text-faint">until {friendlyDate(f.until)}</span>}
                </span>
                <Remove label="Forget this" onClick={() => deleteFact.mutate(f.id)} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {reminders.length > 0 && (
        <Section title="Dates">
          <ul className="divide-y divide-border rounded-2xl border border-border bg-bg-card">
            {reminders.map((d) => (
              <li key={d.task_id}>
                <button type="button" onClick={() => navigate(itemPath(d.task_id as number))} className="pressable flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left">
                  <CalendarHeart size={17} strokeWidth={1.9} className="flex-shrink-0 text-text-muted" />
                  <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{d.description}</span>
                  {d.date && <span className="flex-shrink-0 text-[0.8125rem] text-text-muted">{friendlyDate(d.date)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {open.length > 0 && (
        <Section title="Open to-dos">
          <ul className="divide-y divide-border rounded-2xl border border-border bg-bg-card">
            {open.map((t) => (
              <li key={t.id} className="flex items-center gap-1 pl-1.5 pr-1.5">
                <button
                  type="button"
                  aria-label={`Mark done: ${t.description}`}
                  onClick={() => setStatus.mutate({ taskId: t.id, status: 'done', repeats: !!t.repeat }, { onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['people'] }) })}
                  className="pressable flex h-11 w-9 flex-shrink-0 items-center justify-center"
                >
                  <span className="h-[1.125rem] w-[1.125rem] rounded-full border-2 border-text-faint" />
                </button>
                <button type="button" onClick={() => navigate(itemPath(t.id))} className="pressable min-w-0 flex-1 py-2.5 text-left">
                  <span className="block text-[0.9375rem] leading-snug">{t.description}</span>
                  {t.due_date && <span className="block text-[0.8125rem] text-text-muted">Due {midSentence(dueLabel(t.due_date, t.due_time))}</span>}
                </button>
                <Remove label={`Not about ${person.name}`} onClick={() => unlink.mutate({ id, taskIds: [t.id] })} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* One line each: the note itself (key points and what was said) opens on top, so nothing is repeated here
          and closing it comes straight back to this person. */}
      <Section title="Notes">
        {data.notes.length === 0 && <p className="text-[0.9375rem] text-text-muted">No notes involve {person.name} yet.</p>}
        {data.notes.length > 0 && (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-bg-card">
            {data.notes.map((n) => {
              const full = allNotes?.find((x) => x.id === n.id)
              const points = full ? noteItems(full).map((item) => item.text) : notePoints(n.summary)
              const first = person.name.split(' ')[0].toLowerCase()
              const line = points.find((p) => p.toLowerCase().includes(first)) ?? points[0] ?? n.raw_text
              const space = full ? (full.initiative?.name ?? 'Others') : ''
              return (
                <li key={n.id} className="flex items-center gap-1 pr-1.5">
                  <button type="button" onClick={() => setNoteId(n.id)} className="pressable flex min-w-0 flex-1 items-center gap-2 py-2.5 pl-3.5 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9375rem] leading-snug">{line || '(empty note)'}</span>
                      <span className="block truncate text-[0.8125rem] text-text-muted">
                        {[n.date ? friendlyDate(n.date) : 'Undated', space].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                  </button>
                  <Remove label={`Not about ${person.name}`} onClick={() => unlink.mutate({ id, noteIds: [n.id] })} />
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      {openNote && (
        // The note's sheet floats above the page, so the card itself stays out of sight.
        <div hidden>
          <InteractionCard key={openNote.id} interaction={openNote} autoOpen onClosed={() => setNoteId(null)} />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setDialog('merge')}>
          Merge with someone else
        </Button>
        <Button size="sm" variant="danger" onClick={() => setDialog('remove')}>
          Remove person
        </Button>
      </div>

      {dialog === 'edit' && <EditPerson person={person} onClose={() => setDialog(null)} />}
      {dialog === 'merge' && <Merge person={person} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && (
        <ConfirmDialog
          title={`Remove ${person.name}?`}
          message="What was remembered about them is deleted. Your notes and to-dos stay."
          confirmLabel="Remove"
          busy={remove.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            await remove.mutateAsync(id)
            navigate('/people', { replace: true })
          }}
        />
      )}
    </div>
  )
}
