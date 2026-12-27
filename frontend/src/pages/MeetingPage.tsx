import { useState, type ReactNode } from 'react'
import { Loader2, Share2, Trash2 } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { useDeleteMeeting, useMeeting, useMeetingAction, useTranscript, type Meeting, type MeetingPerson, type Promise_ } from '../api/meetings'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import EmptyState from '../components/EmptyState'
import PageHeader from '../components/PageHeader'
import PeoplePicker from '../components/meetings/PeoplePicker'
import { toast } from '../components/Toast'
import { friendlyDate, shortDate } from '../lib/dates'
import { itemPath } from '../lib/items'
import { minutes } from './MeetingsPage'

const andList = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-text-muted">{title}</h2>
      <div className="overflow-hidden rounded-2xl border border-border bg-bg-card">{children}</div>
    </section>
  )
}

const Line = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 text-[0.9375rem] leading-snug last:border-b-0">{children}</div>
const Due = ({ p }: { p: Promise_ }) => (p.due ? <span className="text-[0.8125rem] text-text-muted"> · by {shortDate(p.due)}</span> : null)

// One meeting on one page.
export default function MeetingPage() {
  const id = Number(useParams().meetingId)
  const { data: m, isError } = useMeeting(id)
  const act = useMeetingAction(id)
  const remove = useDeleteMeeting()
  const navigate = useNavigate()
  const [deleting, setDeleting] = useState<'meeting' | 'transcript' | null>(null)

  if (!m) return (
    <div>
      <PageHeader backTo="/meetings" backLabel="Meetings" />
      {isError ? <EmptyState title="Not found" body="That meeting isn’t here any more." to="/meetings" cta="See your meetings" /> : <p className="text-text-muted">Loading…</p>}
    </div>
  )

  const card = m.card
  const settle = (kind: 'unclear' | 'theirs', index: number, what: string, whose: 'me' | 'them' | 'remind') =>
    act.mutate({ path: 'settle', body: { kind, index, what, whose } }, { onSuccess: () => whose !== 'them' && toast('Added to your to-dos') })
  const send = async () => {
    try {
      if (navigator.share) await navigator.share({ title: m.title, text: m.text ?? '' })
      else {
        await navigator.clipboard.writeText(m.text ?? '')
        toast('Copied. Paste it into a message.')
      }
    } catch {
      // closed the share sheet
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <PageHeader title={m.title} subtitle={[friendlyDate(m.date), minutes(m.seconds), m.place].filter(Boolean).join(' · ')} backTo="/meetings" backLabel="Meetings"
        actions={card ? <Button size="sm" onClick={send}><Share2 size={14} strokeWidth={2.2} /> Send</Button> : undefined} />

      {m.status === 'working' && (
        <p role="status" className="flex items-center gap-2.5 rounded-2xl border border-border bg-bg-card p-4 text-[0.9375rem] text-text-muted">
          <Loader2 size={18} className="animate-spin text-accent" /> Writing the page. You can leave; it will be here.
        </p>
      )}
      {(m.status === 'failed' || m.status === 'recording') && (
        <div className="rounded-2xl border border-border bg-bg-card p-4">
          <p className="mb-3 text-[0.9375rem] text-text-muted">{m.status === 'failed' ? 'The page couldn’t be written just now. The words are safe.' : 'This recording wasn’t finished. If it is still running on another device, leave it.'}</p>
          <Button size="sm" variant="primary" disabled={act.isPending} onClick={() => act.mutate({ path: 'retry' })}>{m.status === 'failed' ? 'Try again' : 'Make the page from what is here'}</Button>
        </div>
      )}
      {m.status === 'empty' && <p className="rounded-2xl border border-border bg-bg-card p-4 text-[0.9375rem] text-text-muted">Hardly anything was heard, so there is no page. Next time put the phone closer to whoever is talking.</p>}

      {card && (
        <>
          <WhoWasThere key={String(m.checked)} m={m} busy={act.isPending} onSave={(people) => act.mutate({ path: 'people', body: { person_ids: people.flatMap((p) => p.id ?? []), names: people.flatMap((p) => (p.id === null ? [p.name] : [])) } })} />
          <p className="px-1 text-[1rem] leading-relaxed">{card.summary}</p>
          {card.unclear.length > 0 && (
            <Part title="Who promised this?">
              {card.unclear.map((p, i) => (
                <Line key={p.what}>
                  <span className="min-w-[10rem] flex-1">{p.what}<Due p={p} /></span>
                  <span className="flex gap-1.5">
                    <Button size="sm" disabled={act.isPending} onClick={() => settle('unclear', i, p.what, 'me')}>Me</Button>
                    <Button size="sm" disabled={act.isPending} onClick={() => settle('unclear', i, p.what, 'them')}>Them</Button>
                  </span>
                </Line>
              ))}
            </Part>
          )}
          {card.mine.length > 0 && (
            <Part title="You promised">
              {card.mine.map((p) => (
                <Line key={p.what}>
                  <span className="min-w-0 flex-1">{p.what}<Due p={p} /></span>
                  {p.task_id && <button type="button" onClick={() => navigate(itemPath(p.task_id!))} className="pressable text-[0.875rem] font-medium text-accent">Open to-do</button>}
                </Line>
              ))}
            </Part>
          )}
          {card.theirs.length > 0 && (
            <Part title="They promised">
              {card.theirs.map((p, i) => (
                <Line key={`${p.who}${p.what}`}>
                  <span className="min-w-[10rem] flex-1"><strong className="font-semibold">{p.who}</strong>: {p.what}<Due p={p} /></span>
                  {p.task_id ? <button type="button" onClick={() => navigate(itemPath(p.task_id!))} className="pressable text-[0.875rem] font-medium text-accent">Open to-do</button> : <Button size="sm" disabled={act.isPending} onClick={() => settle('theirs', i, p.what, 'remind')}>Remind me to ask</Button>}
                </Line>
              ))}
            </Part>
          )}
          {card.decisions.length > 0 && <Part title="Decided">{card.decisions.map((d) => <Line key={d}>{d}</Line>)}</Part>}
          {card.learned.length > 0 && <Part title="Learned">{card.learned.map((x) => <Line key={x.who + x.what}><span><strong className="font-semibold">{x.who}</strong>: {x.what}</span></Line>)}</Part>}
          <Transcript id={id} onDelete={() => setDeleting('transcript')} />
          <p className="px-1 text-[0.8125rem] leading-relaxed text-text-faint">Written by AI from a recording that doesn’t say who is speaking. Check what matters.</p>
        </>
      )}
      <button type="button" onClick={() => setDeleting('meeting')} className="pressable flex items-center justify-center gap-1.5 py-2 text-[0.9375rem] font-medium text-danger"><Trash2 size={16} /> Delete meeting</button>
      {deleting && (
        <ConfirmDialog
          title={deleting === 'meeting' ? 'Delete this meeting?' : 'Delete the transcript?'}
          message={deleting === 'meeting' ? 'The page and the transcript are deleted for good. Its note and to-dos stay.' : 'The word-for-word text is deleted for good. This page stays.'}
          confirmLabel="Delete"
          busy={remove.isPending}
          onCancel={() => setDeleting(null)}
          onConfirm={() => remove.mutate({ id, transcriptOnly: deleting === 'transcript' }, { onSuccess: () => (deleting === 'meeting' ? navigate('/meetings', { replace: true }) : undefined), onSettled: () => setDeleting(null) })}
        />
      )}
    </div>
  )
}

function WhoWasThere({ m, busy, onSave }: { m: Meeting; busy: boolean; onSave: (p: MeetingPerson[]) => void }) {
  const [editing, setEditing] = useState(false)
  const [people, setPeople] = useState(m.people)
  const names = m.people.map((p) => p.name)
  if (editing) return (
    <div className="rounded-2xl border border-border bg-bg-card p-4">
      <p className="mb-2 font-semibold">Who was there?</p>
      <PeoplePicker value={people} onChange={setPeople} />
      <Button size="sm" variant="primary" className="mt-3" disabled={busy} onClick={() => { onSave(people); setEditing(false) }}>Save</Button>
    </div>
  )
  if (m.checked) return (
    <p className="px-1 text-[0.9375rem] text-text-muted">{names.length ? `With ${andList(names)}` : 'Nobody added'} · <button type="button" onClick={() => setEditing(true)} className="pressable font-medium text-accent">Change</button></p>
  )
  return (
    <div className="rounded-2xl border border-accent/40 bg-accent-soft p-4">
      <p className="mb-3 font-semibold">{names.length ? `Was this with ${andList(names)}?` : 'Who was this with?'}</p>
      <div className="flex flex-wrap gap-2">
        {names.length > 0 && <Button size="sm" variant="primary" disabled={busy} onClick={() => onSave(m.people)}>Yes</Button>}
        <Button size="sm" onClick={() => setEditing(true)}>{names.length ? 'Change' : 'Add people'}</Button>
        {names.length === 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onSave([])}>Skip</Button>}
      </div>
    </div>
  )
}

function Transcript({ id, onDelete }: { id: number; onDelete: () => void }) {
  const [open, setOpen] = useState(false)
  const { data } = useTranscript(id, open)
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="pressable self-start px-1 text-[0.9375rem] font-medium text-accent">Read the transcript</button>
  return (
    <Part title="Transcript">
      <div className="max-h-96 overflow-y-auto whitespace-pre-line px-4 py-3 text-[0.875rem] leading-relaxed text-text-muted">{!data ? 'Loading…' : data.text || 'The transcript was deleted.'}</div>
      {data?.text && <button type="button" onClick={onDelete} className="pressable w-full border-t border-border py-2.5 text-[0.875rem] font-medium text-danger">Delete transcript</button>}
    </Part>
  )
}
