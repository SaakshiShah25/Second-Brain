import { useState, type ComponentType } from 'react'
import {
  Baby,
  Briefcase,
  Building2,
  Cake,
  FileText,
  GraduationCap,
  Heart,
  HeartHandshake,
  MapPin,
  PartyPopper,
  Pencil,
  Plane,
  Sparkles,
  ThumbsDown,
  Trash2,
  Users,
  UtensilsCrossed,
  Home,
  type LucideProps,
} from 'lucide-react'
import { useDeleteFact, useEditFact } from '../../api/people'
import type { PersonFact } from '../../api/types'
import { friendlyDate } from '../../lib/dates'
import Button from '../Button'
import { Input } from '../fields'

// One remembered fact: a line with an icon for what it is. Tap it to see where it came from and since when it is true
// (and change either); the day-to-day view stays quiet.

const ICONS: Record<string, ComponentType<LucideProps>> = {
  role: Briefcase,
  company: Building2,
  lives_in: MapPin,
  hometown: Home,
  likes: Heart,
  dislikes: ThumbsDown,
  hobby: Sparkles,
  diet: UtensilsCrossed,
  family: Users,
  children: Baby,
  marital: HeartHandshake,
  education: GraduationCap,
  birthday: Cake,
  anniversary: PartyPopper,
  away: Plane,
}

// What a contact card would call it. Something about their family ("Child (Aarav): ...") says it in its own words.
const LABEL: Record<string, string> = {
  role: 'Job', company: 'Works at', lives_in: 'Lives in', hometown: 'From', likes: 'Likes', dislikes: 'Dislikes', birthday: 'Birthday', anniversary: 'Anniversary',
  diet: 'Food', marital: 'Marital status', education: 'Education', hobby: 'Hobby',
}

const KIND_NOTE: Record<PersonFact['kind'], string> = {
  fixed: 'A fixed date - a note that says something different asks you first.',
  current: 'One value at a time - a newer one replaces it and this moves to Earlier.',
  set: 'One of several things - it stays until you say it ended.',
  temporary: 'For a while - it drops off by itself after its end date.',
}

export function FactIcon({ type, size = 17 }: { type: string; size?: number }) {
  const Icon = ICONS[type] ?? Sparkles
  return <Icon size={size} strokeWidth={1.9} />
}

const today = () => new Date().toLocaleDateString('en-CA')

export default function FactRow({ fact, past, onOpenNote }: { fact: PersonFact; past?: boolean; onOpenNote?: (noteId: number) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<string | null>(null) // set while the wording is being edited
  const [since, setSince] = useState(fact.since?.slice(0, 10) ?? '')
  const edit = useEditFact()
  const remove = useDeleteFact()
  const label = fact.own && fact.value ? LABEL[fact.type] : undefined
  const sinceChanged = since !== (fact.since?.slice(0, 10) ?? '')

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`pressable flex w-full items-center gap-3 px-4 py-2.5 text-left ${past ? 'text-text-muted' : ''}`}
      >
        <span className="flex w-[1.125rem] flex-shrink-0 justify-center text-text-muted">
          <FactIcon type={fact.type} size={18} />
        </span>
        <span className="min-w-0 flex-1 leading-snug">
          {label && <span className="block text-[0.75rem] text-text-muted">{past ? `${label} · before` : label}</span>}
          <span className="block text-[0.9375rem]">{label ? fact.value : fact.text}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-border bg-bg-elevated px-4 py-3 text-[0.8125rem] text-text-muted">
          {text !== null ? (
            <form
              className="flex items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault()
                const next = text.trim()
                if (!next || edit.isPending) return
                if (next !== fact.text) await edit.mutateAsync({ id: fact.id, text: next })
                setText(null)
              }}
            >
              <Input autoFocus value={text} maxLength={200} aria-label="Edit what is remembered" onChange={(e) => setText(e.target.value)} />
              <Button type="submit" disabled={!text.trim() || edit.isPending}>
                Save
              </Button>
              <button type="button" onClick={() => setText(null)} className="pressable flex-shrink-0 px-1 font-medium">
                Cancel
              </button>
            </form>
          ) : (
            <>
              <p>{past ? `Stopped being true${fact.until ? ` on ${friendlyDate(fact.until)}` : ''}.` : KIND_NOTE[fact.kind]}</p>
              {fact.until && !past && <p>Ends {friendlyDate(fact.until)}.</p>}
              {!past && fact.kind !== 'temporary' && (
                <label className="flex flex-wrap items-center gap-2">
                  <span>True since</span>
                  <input
                    type="date"
                    value={since}
                    max={today()}
                    onChange={(e) => setSince(e.target.value)}
                    className="h-9 rounded-lg border border-border-strong bg-bg-card px-2 text-[0.875rem] text-text"
                  />
                  {sinceChanged && (
                    <Button size="sm" disabled={edit.isPending} onClick={() => edit.mutate({ id: fact.id, since })}>
                      Save
                    </Button>
                  )}
                </label>
              )}
              <p className="flex flex-wrap items-center gap-x-1.5">
                {fact.noted_on ? `Noted ${friendlyDate(fact.noted_on)}` : 'Added by hand'}
                {fact.note_id && onOpenNote && (
                  <button type="button" onClick={() => onOpenNote(fact.note_id!)} className="pressable inline-flex items-center gap-1 font-medium text-accent">
                    <FileText size={13} strokeWidth={2} /> From this note
                  </button>
                )}
              </p>
              <div className="flex gap-2">
                {!past && (
                  <Button size="sm" onClick={() => setText(fact.text)}>
                    <Pencil size={14} strokeWidth={2.2} /> Edit
                  </Button>
                )}
                <Button size="sm" variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(fact.id)}>
                  <Trash2 size={14} strokeWidth={2.2} /> Forget
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </li>
  )
}
