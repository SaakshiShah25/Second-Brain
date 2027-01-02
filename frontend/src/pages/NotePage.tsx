import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Ellipsis, FileDown, Info, Sparkles, Trash2, TriangleAlert } from 'lucide-react'
import { useDocuments, uploadDocument, useRefreshDocuments } from '../api/documents'
import { useInitiatives } from '../api/initiatives'
import { api } from '../api/client'
import { useCreateNote, useDeleteInteraction, useNotes, useUpdateInteraction } from '../api/notes'
import { useTasks } from '../api/tasks'
import type { Interaction } from '../api/types'
import BackLink from '../components/BackLink'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import { Input, Label, Textarea } from '../components/fields'
import IconTile, { KindTile, SpaceIcon } from '../components/IconTile'
import { ListGroup, ListRow } from '../components/ListGroup'
import NoteEditor from '../components/notes/NoteEditor'
import { useNoteVoice } from '../components/notes/NoteVoice'
import Sheet from '../components/Sheet'
import { toast } from '../components/Toast'
import { goBack } from '../lib/backCloses'
import { isOffline } from '../lib/connection'
import { fullDate } from '../lib/dates'
import { notePoints } from '../lib/initiativeFilter'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { hue } from '../lib/kinds'
import { noteTitle } from '../lib/noteText'
import { plainText } from '../lib/plainText'
import { sayError } from '../lib/plainWords'
import { shareOrDownload } from '../lib/shareFile'
import { before } from '../lib/trail'

const PAUSE = 1200 // saved this long after the last key
const SETTLED = 15_000 // and read (search, people) once nothing has been written for this long

// A title is the first line, written as a heading, so the note is one piece of text wherever else it is read.
function split(raw: string): { title: string; body: string } {
  const m = /^#\s+(.*)(?:\n+|$)/.exec(raw)
  return m ? { title: plainText(m[1]), body: raw.slice(m[0].length) } : { title: '', body: raw }
}
const join = (title: string, body: string) => (title.trim() ? `# ${title.trim()}${body.trim() ? `\n\n${body.trim()}` : ''}` : body.trim())
const firstWords = (raw: string) => plainText(raw).slice(0, 120)

export default function NotePage() {
  const { noteId } = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const { data: notes, isError, refetch } = useNotes()
  const id = noteId === 'new' ? null : Number(noteId)
  const note = notes?.find((n) => n.id === id)
  // The page stays as it is while a new note gets its id: only opening another note starts it afresh.
  const [made, setMade] = useState<number | null>(null)
  if (id === null || id === made)
    return <Writing key="new" note={note} spaceId={Number(search.get('space')) || null} speak={search.get('speak') === '1'} onMade={(n) => {
      setMade(n)
      navigate(`/note/${n}`, { replace: true })
    }} />
  if (note) return <Writing key={id} note={note} spaceId={note.initiative_id} />
  return (
    <div className="py-10 text-center text-[0.9375rem] text-text-muted">
      {isError ? 'Couldn’t load this note. ' : notes ? 'This note isn’t here any more. ' : 'Loading…'}
      {(isError || notes) && (
        <button type="button" onClick={() => (isError ? refetch() : navigate('/notes'))} className="pressable font-medium text-accent">
          {isError ? 'Try again' : 'Go to Spaces'}
        </button>
      )}
    </div>
  )
}

type State = 'idle' | 'typing' | 'saving' | 'saved' | 'failed'

function Writing({ note, spaceId, speak = false, onMade }: { note?: Interaction; spaceId: number | null; speak?: boolean; onMade?: (id: number) => void }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const { data: spaces } = useInitiatives()
  const { data: documents } = useDocuments()
  const refreshDocuments = useRefreshDocuments()
  const create = useCreateNote()
  const update = useUpdateInteraction()
  const remove = useDeleteInteraction()
  const { data: taskData } = useTasks('all')
  const [start] = useState(() => split(note?.raw_text ?? ''))
  // null: nobody has given this note a title, so it shows what it is about (lib/noteText.ts). It only becomes the note's own title, and part of
  // its words, once it is changed here.
  const [title, setTitle] = useState<string | null>(start.title || (note ? null : ''))
  const [space, setSpace] = useState<number | null>(spaceId)
  const [state, setState] = useState<State>('idle')
  const [sheet, setSheet] = useState<'more' | 'details' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // What is on the page, what the server has, and what it had before this visit (so what is remembered follows the whole edit).
  const page = useRef({ title: start.title, body: start.body })
  const text = useRef(note?.raw_text ?? '')
  const settled = useRef(note?.raw_text ?? '')
  const idRef = useRef<number | null>(note ? (note.source_id ?? note.id) : null)
  const summaryFollows = useRef(!note || !note.summary || [note.raw_text?.slice(0, 120), firstWords(note.raw_text ?? '')].includes(note.summary))
  const timers = useRef<{ save?: number; settle?: number }>({})
  const running = useRef<Promise<void>>(Promise.resolve())
  const spaceRef = useRef(space)
  spaceRef.current = space
  const alive = useRef(true)

  const save = useCallback(
    (finish: boolean) => {
      window.clearTimeout(timers.current.save)
      // One after the other: a save that starts while one is on its way would otherwise make a new note twice.
      running.current = running.current.then(async () => {
        const next = join(page.current.title, page.current.body)
        const isNew = idRef.current === null
        if (isNew ? !next : next === text.current && !(finish && settled.current !== next)) return
        if (!isNew && !next) return // an emptied note keeps its last words until it is deleted
        // Without a connection every save would be one more change waiting to be sent, so it is kept once, on leaving.
        if (!finish && isOffline()) return
        if (alive.current) setState('saving')
        const fields: Record<string, unknown> = { raw_text: next, ...(summaryFollows.current ? { summary: firstWords(next) } : {}) }
        try {
          if (isNew) {
            const got = await create.mutateAsync({ raw_text: next, initiative_id: spaceRef.current })
            idRef.current = got.id
            settled.current = next
            if (alive.current) onMade?.(got.id)
          } else if (finish || idRef.current! < 0) {
            await update.mutateAsync({ interactionId: idRef.current!, fields, was: settled.current })
            settled.current = next
          } else {
            await api.patch(`/api/notes/${idRef.current}`, { ...fields, draft: true })
            // Lists elsewhere show the new words without loading everything again.
            client.setQueryData<Interaction[]>(['notes'], (old) => old?.map((n) => (n.id === idRef.current ? { ...n, ...(fields as Partial<Interaction>) } : n)))
          }
          text.current = next
          if (alive.current) {
            setError(null)
            setState(join(page.current.title, page.current.body) === next ? 'saved' : 'typing')
          }
        } catch (e) {
          if (alive.current) {
            setError(sayError(e, 'Not saved yet.'))
            setState('failed')
          }
        }
      })
      return running.current
    },
    // The mutation objects change on every render; their mutateAsync does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const touched = () => {
    setState('typing')
    window.clearTimeout(timers.current.save)
    window.clearTimeout(timers.current.settle)
    timers.current.save = window.setTimeout(() => void save(false), PAUSE)
    timers.current.settle = window.setTimeout(() => void save(true), SETTLED)
  }

  useEffect(() => {
    alive.current = true
    const t = timers.current
    const onHide = () => document.visibilityState === 'hidden' && void save(true)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      alive.current = false
      window.clearTimeout(t.settle)
      void save(true)
    }
  }, [save])

  // A Private space's note can hold pictures too: "locked" keeps AI from reading them.
  const isPrivate = spaces?.find((s) => s.id === space)?.privacy === 'private'
  const writer = useRef<((words: string) => void) | null>(null)
  const voice = useNoteVoice({
    spaceId: space,
    closed: isPrivate,
    startNow: speak,
    onWords: (words) => {
      if (writer.current) return writer.current(words)
      // The page was left while the words were being written down: they are added to the note all the same.
      page.current.body = `${page.current.body.trim()}\n\n${words}`.trim()
      void save(true).then(() => toast('What you said was added to the note'))
    },
  })
  async function addPicture(file: File) {
    const doc = await uploadDocument(file, { locked: true, words: '', spaceId: space })
    refreshDocuments()
    return { id: doc.id, title: doc.title ?? 'Picture' }
  }

  function move(to: number | null) {
    setSpace(to)
    if (note) update.mutate({ interactionId: note.id, fields: { initiative_id: to } })
  }

  async function exportPdf() {
    setSheet(null)
    if (!note) return
    try {
      await save(true)
      const { buildNotePdf } = await import('../lib/notePdf')
      await shareOrDownload(await buildNotePdf({ ...note, raw_text: plainText(text.current) }, (taskData?.tasks ?? []).filter((t) => t.interaction_id === note.id)))
    } catch (e) {
      setError(sayError(e, "Couldn't make the PDF. Please try again."))
    }
  }

  const said = { idle: '', typing: isOffline() ? 'Saved when you leave' : 'Saving…', saving: 'Saving…', saved: 'Saved', failed: error ?? 'Not saved yet' }[state]
  const points = note && !summaryFollows.current ? notePoints(note.summary) : []
  const decisions = note?.decisions ?? []
  const concerns = note?.concerns ?? []
  const named = note ? noteTitle({ ...note, raw_text: page.current.body }, (taskData?.tasks ?? []).filter((t) => t.interaction_id === note.id)) : ''
  // The title says the only key point already.
  const showPoints = points.length > 1 || (points.length === 1 && title !== null)
  const inSpace = spaces?.find((s) => s.id === space) ?? null
  const color = getInitiativeStyle(inSpace)?.color ?? hue('violet')
  const alsoIn = note?.also_in ?? []

  return (
    <div className="flex flex-1 flex-col">
      <header className="mb-2 flex h-11 items-center gap-1">
        <BackLink to="/notes" label="Spaces" />
        <span className="flex-1" />
        {state === 'failed' ? (
          <button type="button" onClick={() => void save(true)} className="pressable min-w-0 truncate text-[0.8125rem] font-medium text-danger">
            Not saved. Try again
          </button>
        ) : (
          <span aria-live="polite" className="text-[0.8125rem] text-text-faint">{said}</span>
        )}
        {note && (
          <button type="button" onClick={() => setSheet('more')} aria-label="More about this note" className="pressable -mr-2 flex h-11 w-11 items-center justify-center text-text-muted">
            <Ellipsis size={22} strokeWidth={2} />
          </button>
        )}
      </header>

      {/* The colour and icon of the space it is in, as on the space's own page. */}
      <div className="mb-4 rounded-3xl px-4 pt-3.5 pb-4" style={{ background: `color-mix(in srgb, ${color} 15%, var(--sb-bg-card))` }}>
        <label className="pressable relative -ml-1 inline-flex max-w-full items-center gap-2 rounded-full p-1 pr-2 text-[0.875rem] font-semibold focus-within:ring-2 focus-within:ring-accent/40">
          {inSpace ? <SpaceIcon space={inSpace} size="xs" /> : <KindTile kind="note" size="xs" />}
          <span className="truncate">{inSpace?.name ?? 'Others'}</span>
          <ChevronDown size={15} strokeWidth={2.3} className="flex-shrink-0 text-text-muted" />
          <select aria-label="Space" value={space ?? ''} onChange={(e) => move(e.target.value ? Number(e.target.value) : null)} className="absolute inset-0 w-full cursor-pointer opacity-0">
            <option value="">Others</option>
            {spaces?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <textarea
          value={title ?? named}
          rows={1}
          aria-label="Title"
          placeholder="Title"
          maxLength={200}
          autoFocus={!note && !speak}
          onChange={(e) => {
            const v = e.target.value.replace(/\n/g, ' ')
            setTitle(v)
            page.current.title = v
            touched()
          }}
          // A title wiped out goes back to what the note is about: a note is never without one.
          onBlur={() => note && title !== null && !title.trim() && setTitle(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            document.querySelector<HTMLElement>('.note-body')?.focus()
          }}
          className="mt-2 block [field-sizing:content] w-full resize-none bg-transparent text-[1.5rem] leading-tight font-semibold tracking-[-0.02em] text-text placeholder:text-text-muted focus:outline-none"
        />
        {note && <p className="mt-1.5 text-[0.8125rem] text-text-muted">{[fullDate(note.date), note.added_by_name && `by ${note.added_by_name}`, alsoIn.length > 0 && `also in ${alsoIn.join(', ')}`].filter(Boolean).join(' · ')}</p>}
      </div>

      {(showPoints || decisions.length + concerns.length > 0) && (
        <details open={points.length <= 5} className="group mb-5 rounded-2xl border border-border bg-bg-card px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[0.9375rem] font-semibold [&::-webkit-details-marker]:hidden">
            <IconTile icon={Sparkles} color={color} size="xs" /> Key points
            <span className="flex-1" />
            <ChevronDown size={17} strokeWidth={2.2} className="text-text-muted group-open:rotate-180" />
          </summary>
          <ul className="mt-2.5 flex flex-col gap-2 text-[0.9375rem] leading-snug">
            {showPoints &&
              points.map((p, i) => (
                <li key={i} className="flex gap-2.5">
                  <span aria-hidden="true" className="flex h-[1.3rem] w-4 flex-shrink-0 items-center justify-center">
                    <span className="h-[0.4375rem] w-[0.4375rem] rounded-full" style={{ background: color }} />
                  </span>
                  <span className="min-w-0">{p}</span>
                </li>
              ))}
            {[...decisions.map((t) => ({ t, k: 'Decided', Icon: Check, c: 'green' })), ...concerns.map((t) => ({ t, k: 'Concern', Icon: TriangleAlert, c: 'sun' }))].map((x, i) => (
              <li key={`x${i}`} className="flex gap-2.5">
                <x.Icon aria-hidden="true" size={16} strokeWidth={2.6} className="mt-[0.15rem] flex-shrink-0" style={{ color: hue(x.c) }} />
                <span className="min-w-0">
                  <span className="font-semibold">{x.k}:</span> {x.t}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <NoteEditor
        initial={start.body}
        onChange={(markdown) => {
          page.current.body = markdown
          touched()
        }}
        onPicture={documents?.ready ? addPicture : undefined}
        writer={writer}
        mic={voice.mic}
        bar={voice.bar}
      />

      {sheet === 'more' && note && (
        <Sheet onClose={() => setSheet(null)}>
          <ListGroup>
            <ListRow icon={Info} label="Details" detail="Date, place, key points" onClick={() => setSheet('details')} />
            <ListRow icon={FileDown} label="Export as PDF" onClick={exportPdf} />
            <ListRow icon={Trash2} danger label="Delete note" onClick={() => setSheet('delete')} />
          </ListGroup>
        </Sheet>
      )}
      {sheet === 'details' && note && <DetailsSheet note={note} plain={summaryFollows.current} onClose={() => setSheet(null)} />}
      {sheet === 'delete' && note && (
        <ConfirmDialog
          title="Delete this note?"
          message={note.shared_original ? `These words are also in ${alsoIn.join(', ') || 'other spaces'}. Deleting them here deletes them there too, with their to-dos. This cannot be undone.` : 'To-dos that came from it are deleted too. This cannot be undone.'}
          confirmLabel="Delete note"
          busy={remove.isPending}
          busyLabel="Deleting…"
          onCancel={() => setSheet(null)}
          onConfirm={() => {
            window.clearTimeout(timers.current.save)
            window.clearTimeout(timers.current.settle)
            remove.mutate(note.source_id ?? note.id, {
              onSuccess: () => {
                page.current = split(text.current) // nothing left to save on the way out
                settled.current = text.current
                // Back to where it was opened from: its space, a person, a to-do.
                if (before()) goBack()
                else navigate('/notes', { replace: true })
              },
              onError: () => setSheet(null),
            })
          }}
        />
      )}
    </div>
  )
}

const lines = (t: string) => t.split('\n').map((s) => s.trim().replace(/^[-•*]\s+/, '')).filter(Boolean)

function DetailsSheet({ note, plain, onClose }: { note: Interaction; plain: boolean; onClose: () => void }) {
  const update = useUpdateInteraction()
  const [form, setForm] = useState(() => ({
    date: note.date ?? '',
    location: note.location ?? '',
    points: plain ? '' : notePoints(note.summary).join('\n'),
    decisions: (note.decisions ?? []).join('\n'),
    concerns: (note.concerns ?? []).join('\n'),
  }))
  const was = useMemo(() => form, []) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  return (
    <Sheet onClose={update.isPending ? undefined : onClose} title="Details" tall drawer>
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault()
          const fields: Record<string, unknown> = {}
          if (form.date !== was.date) fields.date = form.date || null
          if (form.location !== was.location) fields.location = form.location
          if (form.points !== was.points) fields.summary = lines(form.points).map((p) => `- ${p}`).join('\n') || firstWords(note.raw_text ?? '')
          if (form.decisions !== was.decisions) fields.decisions = lines(form.decisions)
          if (form.concerns !== was.concerns) fields.concerns = lines(form.concerns)
          if (!Object.keys(fields).length) return onClose()
          update.mutate({ interactionId: note.id, fields }, { onSuccess: onClose })
        }}
      >
        <div>
          <Label>Date</Label>
          <Input type="date" value={form.date} onChange={set('date')} />
        </div>
        <div>
          <Label>Place</Label>
          <Input value={form.location} onChange={set('location')} />
          {note.maps_url && (
            <a href={note.maps_url} target="_blank" rel="noopener noreferrer" className="mt-1.5 block text-[0.875rem] text-link">
              {note.geo_address ?? 'Open the map'}
            </a>
          )}
        </div>
        <div>
          <Label>Key points, one per line</Label>
          <Textarea rows={4} value={form.points} onChange={set('points')} />
        </div>
        <div>
          <Label>Decisions, one per line</Label>
          <Textarea rows={2} value={form.decisions} onChange={set('decisions')} />
        </div>
        <div>
          <Label>Concerns, one per line</Label>
          <Textarea rows={2} value={form.concerns} onChange={set('concerns')} />
        </div>
        <Button type="submit" variant="primary" block disabled={update.isPending}>
          {update.isPending ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </Sheet>
  )
}
