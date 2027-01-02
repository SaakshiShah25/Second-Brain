import { useState, type ComponentType, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { History, MessageCircleQuestion, MoreHorizontal, Pencil, Plus, Sparkles, Trash2, Unlink, UsersRound, X, type LucideProps } from 'lucide-react'
import {
  useAddFact,
  useMergePerson,
  usePeople,
  usePerson,
  useRemovePerson,
  useUnlinkPerson,
  useUpdatePerson,
} from '../api/people'
import { useTasks } from '../api/tasks'
import type { PersonFact, PersonRow } from '../api/types'
import { friendlyDate } from '../lib/dates'
import { notePoints } from '../lib/initiativeFilter'
import { aboutLine } from '../lib/contacts'
import { itemPath } from '../lib/items'
import { noteHead } from '../lib/noteText'
import Avatar, { personColor } from '../components/Avatar'
import Celebrate from '../components/Celebrate'
import Tick from '../components/Tick'
import TodoWords from '../components/people/TodoWords'
import { useComingUp } from '../lib/useComingUp'
import { useSeenOpen } from '../lib/useSeenOpen'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import EmptyState from '../components/EmptyState'
import AskAboutPerson from '../components/people/AskAboutPerson'
import ComingUp from '../components/people/ComingUp'
import FactRow from '../components/people/FactRow'
import LastConversationSheet from '../components/people/LastConversation'
import SummarySheet from '../components/people/SummarySheet'
import { ListGroup, ListRow } from '../components/ListGroup'
import { NoteRow } from '../components/SpaceNotes'
import PageHeader from '../components/PageHeader'
import Sheet from '../components/Sheet'
import { toast } from '../components/Toast'
import { Input, Label } from '../components/fields'
import { sayError } from '../lib/plainWords'
import { KindTile } from '../components/IconTile'
import { useKept } from '../lib/useTrail'

// One person, laid out like a contact card: who they are, four things to do, then what is known, what is open and the notes.
// Asking, the recap and adding something open in a sheet, so the page itself stays quiet.

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[0.875rem] font-semibold text-text-muted">{title}</h2>
      <div className="overflow-hidden rounded-2xl bg-bg-card ring-1 ring-border">{children}</div>
    </section>
  )
}

// The row under the name, as on a phone's contact card.
function Action({ icon: Icon, label, onClick }: { icon: ComponentType<LucideProps>; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="pressable flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-2xl bg-bg-elevated py-2.5 text-accent">
      <Icon size={20} strokeWidth={1.9} />
      <span className="text-[0.75rem] font-medium">{label}</span>
    </button>
  )
}

function MoreRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="pressable w-full border-t border-border px-4 py-2.5 text-left text-[0.9375rem] font-medium text-link">
      {label}
    </button>
  )
}

function AddFact({ person, onClose }: { person: PersonRow; onClose: () => void }) {
  const addFact = useAddFact()
  const [fact, setFact] = useState('')
  const first = person.name.split(' ')[0]
  return (
    <Sheet onClose={onClose} title={`Remember about ${first}`}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!fact.trim() || addFact.isPending) return
          await addFact.mutateAsync({ id: person.id, text: fact.trim() }).then(() => {
            toast('Saved')
            onClose()
          }, () => undefined)
        }}
      >
        <Input autoFocus value={fact} maxLength={200} aria-label={`Something to remember about ${first}`} placeholder="Lives in Bangalore" onChange={(e) => setFact(e.target.value)} />
        <Button type="submit" variant="primary" size="lg" block disabled={!fact.trim() || addFact.isPending}>
          {addFact.isPending ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </Sheet>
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
            setError(sayError(err, "Couldn't save that - please try again."))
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

const FEW_FACTS = 6
const FEW_NOTES = 3

type Dialog = 'menu' | 'edit' | 'merge' | 'remove' | 'ask' | 'summary' | 'last' | 'add'

export default function PersonPage() {
  const id = Number(useParams().personId)
  return <OnePerson key={id} id={id} />
}

function OnePerson({ id }: { id: number }) {
  const navigate = useNavigate()
  const { data, isLoading, isError } = usePerson(id)
  const unlink = useUnlinkPerson()
  const remove = useRemovePerson()
  const { data: everyTask } = useTasks('all')
  const live = new Map(everyTask?.tasks.map((t) => [t.id, t])) // ticked a moment ago, before the person is read again
  const tasks = (data?.tasks ?? []).map((t) => live.get(t.id) ?? t)
  const coming = useComingUp(data?.upcoming ?? [])
  const comingNow = new Set(coming.rows.map((e) => e.task_id))
  // What was ticked here keeps its place, with its green tick. One ticked under "Coming up" keeps it there.
  const ticked = useSeenOpen(tasks.filter((t) => !comingNow.has(t.id)).map((t) => ({ id: t.id, open: t.status === 'open' })))
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [everyFact, setEveryFact] = useKept('facts', false)
  const [everyNote, setEveryNote] = useKept('notes', false)
  const [earlier, setEarlier] = useKept('earlier', false)
  const [unlinking, setUnlinking] = useState(false) // "this isn't about them": a cross on every note and to-do
  const close = () => setDialog(null)
  const openNote = (note: number) => navigate(`/note/${note}`)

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
  const first = person.name.split(' ')[0]
  const upcoming = coming.rows
  const comingTasks = new Set(upcoming.map((e) => e.task_id))
  const open = tasks.filter((t) => (t.status === 'open' || ticked.has(t.id)) && (unlinking || !comingTasks.has(t.id))) // one that is coming up is already there
  // a birthday or anniversary that is a remembered fact already shows there (and can be edited); only other yearly reminders are listed here
  const factReminders = new Set(data.facts.map((f) => f.task_id).filter((x) => x != null))
  const reminders = data.dates.filter((d) => d.task_id != null && !d.from_fact && !factReminders.has(d.task_id) && !comingTasks.has(d.task_id))
  // The line under the name says their job already.
  const inHeader = (f: PersonFact) => f.own && ((f.type === 'role' && f.value === person.role) || (f.type === 'company' && f.value === person.company))
  const about = aboutLine(person)
  const facts = everyFact ? data.facts : data.facts.filter((f) => !inHeader(f)).slice(0, FEW_FACTS)
  const notes = everyNote || unlinking ? data.notes : data.notes.slice(0, FEW_NOTES)
  // Called what it is called in its space; the line under it is the one about this person, when there is one.
  const headOf = (n: (typeof data.notes)[number]) => {
    const { title, preview } = noteHead(n, everyTask?.tasks.filter((t) => t.interaction_id === n.id))
    const about = [...notePoints(n.summary), ...n.decisions, ...n.concerns].find((p) => p !== title && p.toLowerCase().includes(first.toLowerCase()))
    return { title, preview: about ?? preview }
  }

  return (
    <>
      <PageHeader
        backTo="/people"
        backLabel="People"
        name={person.name}
        actions={
          <button type="button" onClick={() => setDialog('menu')} aria-label="More" className="pressable -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-link">
            <MoreHorizontal size={24} strokeWidth={2} />
          </button>
        }
      />
    <div className="flex flex-col gap-5">
      <div>
        <div className="flex flex-col items-center rounded-3xl px-4 py-5 text-center" style={{ background: `color-mix(in srgb, ${personColor(person.id)} 14%, var(--sb-bg-card))` }}>
          <Avatar id={person.id} name={person.name} size="lg" />
          <h1 className="mt-3 font-display text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{person.name}</h1>
          {about && <p className="mt-1 text-[0.9375rem] text-text-muted">{about}</p>}
        </div>
        <div className="mt-4 flex gap-2">
          <Action icon={MessageCircleQuestion} label="Ask" onClick={() => setDialog('ask')} />
          <Action icon={Sparkles} label="Recap" onClick={() => setDialog('summary')} />
          <Action icon={History} label="Last talk" onClick={() => setDialog('last')} />
          <Action icon={Plus} label="Add" onClick={() => setDialog('add')} />
        </div>
      </div>

      {upcoming.length > 0 && (
        <Section title="Coming up">
          <ComingUp upcoming={upcoming} onTick={coming.keep} />
        </Section>
      )}

      {(facts.length > 0 || data.history?.length > 0) && (
        <Section title="About">
          <ul className="divide-y divide-border">
            {facts.map((f) => (
              <FactRow key={f.id} fact={f} onOpenNote={openNote} />
            ))}
          </ul>
          {!everyFact && data.facts.length > facts.length && <MoreRow label={`Show all ${data.facts.length}`} onClick={() => setEveryFact(true)} />}
          {data.history?.length > 0 && (
            <>
              <MoreRow label={earlier ? 'Hide what changed' : 'What changed'} onClick={() => setEarlier((v) => !v)} />
              {earlier && (
                <ul className="divide-y divide-border border-t border-border">
                  {data.history.map((f) => (
                    <FactRow key={f.id} fact={f} past onOpenNote={openNote} />
                  ))}
                </ul>
              )}
            </>
          )}
        </Section>
      )}

      {reminders.length > 0 && (
        <Section title="Dates">
          <ul className="divide-y divide-border">
            {reminders.map((d) => (
              <li key={d.task_id}>
                <button type="button" onClick={() => navigate(itemPath(d.task_id as number))} className="pressable flex w-full items-center gap-3 px-4 py-2.5 text-left">
                  <KindTile kind="birthday" size="sm" />
                  <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{d.description}</span>
                  {d.date && <span className="flex-shrink-0 text-[0.8125rem] text-text-muted">{friendlyDate(d.date)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {open.length > 0 && (
        <Section title="To-dos">
          <Celebrate items={open.map((t) => ({ id: t.id, done: t.status === 'done' }))} />
          <ul className="divide-y divide-border">
            {open.map((t) => (
              <li key={t.id} className="flex items-center pr-2 pl-1.5">
                <Tick task={t} small />
                <button type="button" onClick={() => navigate(itemPath(t.id))} className="pressable min-w-0 flex-1 py-2.5 text-left">
                  <TodoWords task={t} />
                </button>
                {unlinking && <Remove label={`Not about ${person.name}`} onClick={() => unlink.mutate({ id, taskIds: [t.id] })} />}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* As in a space: each opens the note's own page, and Back comes back to this person. */}
      {data.notes.length > 0 ? (
        <Section title="Notes">
          <ul className="divide-y divide-border">
            {notes.map((n) => (
              <li key={n.id} className={`flex items-center ${unlinking ? 'pr-2' : ''}`}>
                <NoteRow {...headOf(n)} date={n.date} onOpen={() => openNote(n.id)} />
                {unlinking && <Remove label={`Not about ${person.name}`} onClick={() => unlink.mutate({ id, noteIds: [n.id] })} />}
              </li>
            ))}
          </ul>
          {notes.length < data.notes.length && <MoreRow label={`Show all ${data.notes.length}`} onClick={() => setEveryNote(true)} />}
        </Section>
      ) : (
        data.facts.length === 0 && <p className="py-2 text-center text-[0.9375rem] text-text-muted">Nothing about {first} yet. Mention {first} in a note, or tap Add.</p>
      )}

      {data.meetings?.length > 0 && (
        <Section title="Meetings">
          <ul className="divide-y divide-border">
            {data.meetings.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => navigate(`/meetings/${m.id}`)} className="pressable block w-full px-4 py-2.5 text-left">
                  <span className="block truncate text-[0.9375rem] leading-snug">{m.title}</span>
                  <span className="block truncate text-[0.8125rem] text-text-muted">{friendlyDate(m.date)}{m.place ? ` · ${m.place}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {unlinking && (
        <div className="sticky bottom-2 z-10 flex items-center gap-3 rounded-2xl bg-bg-card py-2 pr-2 pl-4 shadow-card ring-1 ring-border">
          <p className="min-w-0 flex-1 text-[0.875rem] text-text-muted">Tap the cross on anything that isn’t about {first}. It stays saved.</p>
          <Button size="sm" variant="primary" onClick={() => setUnlinking(false)}>Done</Button>
        </div>
      )}

      {dialog === 'menu' && (
        <Sheet onClose={close}>
          <ListGroup>
            <ListRow icon={Pencil} label="Edit" onClick={() => setDialog('edit')} />
            <ListRow icon={UsersRound} label="Merge with someone else" onClick={() => setDialog('merge')} />
            <ListRow
              icon={Unlink}
              label={`Something here isn’t about ${first}`}
              onClick={() => {
                setUnlinking(true)
                close()
              }}
            />
            <ListRow icon={Trash2} danger label={`Remove ${first}`} onClick={() => setDialog('remove')} />
          </ListGroup>
        </Sheet>
      )}
      {dialog === 'ask' && (
        <Sheet onClose={close} title={`Ask about ${first}`} tall>
          <AskAboutPerson person={person} />
        </Sheet>
      )}
      {dialog === 'summary' && <SummarySheet profile={{ ...data, tasks }} upcoming={upcoming} onTick={coming.keep} onClose={close} />}
      {dialog === 'last' && (
        <LastConversationSheet
          person={person}
          onClose={close}
          onOpen={openNote}
        />
      )}
      {dialog === 'add' && <AddFact person={person} onClose={close} />}
      {dialog === 'edit' && <EditPerson person={person} onClose={close} />}
      {dialog === 'merge' && <Merge person={person} onClose={close} />}
      {dialog === 'remove' && (
        <ConfirmDialog
          title={`Remove ${person.name}?`}
          message="What was remembered about them is deleted. Your notes and to-dos stay."
          confirmLabel="Remove"
          busy={remove.isPending}
          onCancel={close}
          onConfirm={async () => {
            await remove.mutateAsync(id)
            navigate('/people', { replace: true })
          }}
        />
      )}
    </div>
    </>
  )
}
