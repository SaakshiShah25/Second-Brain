import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CircleCheckBig, ExternalLink, NotebookText, Search } from 'lucide-react'
import { SOURCE_NAME, SOURCES, useApps, useConnectApp, useDisconnectApp, useSearchApp, wholeOf, type Found, type Source } from '../api/apps'
import { useInitiatives } from '../api/initiatives'
import { useCreateNote } from '../api/notes'
import { useCreateItem } from '../api/tasks'
import Button from '../components/Button'
import ConfirmDialog from '../components/ConfirmDialog'
import { Select } from '../components/fields'
import PageHeader from '../components/PageHeader'
import Segmented from '../components/Segmented'
import Sheet from '../components/Sheet'
import { toast } from '../components/Toast'
import { noteFrom, todoFrom } from '../lib/fromApps'
import { shortDate } from '../lib/dates'
import { isPhoneApp } from '../lib/phoneApp'
import { sayError } from '../lib/plainWords'

const CAN: Record<Source, string> = {
  gmail: 'Find an email and keep it as a note or a to-do.',
  slack: 'Find a message you can see in Slack and turn it into a to-do.',
  drive: 'Find a file by its name or by what it says.',
}

// Gmail, Slack and Google Drive in one search box. Results are only shown; what the person keeps becomes a note or a to-do.
export default function AppsPage() {
  const [params, setParams] = useSearchParams()
  const { data: apps, isError, refetch } = useApps()
  const connect = useConnectApp()
  const off = useDisconnectApp()
  const [words, setWords] = useState(params.get('q') ?? '')
  const [open, setOpen] = useState<Found | null>(null)
  const [leaving, setLeaving] = useState(false)
  const wanted = params.get('in') as Source | null
  const source = wanted && SOURCES.includes(wanted) ? wanted : (SOURCES.find((s) => apps?.[s].on) ?? 'gmail')
  const app = apps?.[source]
  const q = params.get('q') ?? ''
  const { data: found, error, isFetching } = useSearchApp(app?.on ? source : undefined, q)

  useEffect(() => {
    const wait = window.setTimeout(() => {
      if (words.trim() === q) return
      setParams((p) => {
        if (words.trim()) p.set('q', words.trim())
        else p.delete('q')
        return p
      }, { replace: true })
    }, 500)
    return () => window.clearTimeout(wait)
  }, [words, q, setParams])

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader title="Gmail, Slack and Drive" backTo="/you" backLabel="You" />
      {isError && !apps && (
        <p className="text-[0.9375rem] text-text-muted">
          Couldn’t load this. <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">Try again</button>
        </p>
      )}
      {apps && app && (
        <>
          <Segmented<Source>
            className="mb-3"
            value={source}
            onChange={(s) => setParams((p) => { p.set('in', s); return p }, { replace: true })}
            options={SOURCES.map((s) => ({ value: s, label: s === 'drive' ? 'Drive' : SOURCE_NAME[s] }))}
          />
          {!app.on && (
            <div className="rounded-2xl border border-border bg-bg-card p-5">
              <p className="text-[0.9375rem] font-medium">{CAN[source]}</p>
              <p className="mt-1.5 mb-4 text-[0.875rem] leading-relaxed text-text-muted">We can only read, never send or change anything. What a search finds isn’t stored and no AI sees it, unless you save it here.</p>
              {app.ready ? (
                <Button variant="primary" disabled={connect.isPending} onClick={() => (isPhoneApp() ? toast('Connect it from the website, on any browser. It works here afterwards.') : connect.mutate(source))}>
                  {connect.isPending ? 'Opening…' : `Connect ${SOURCE_NAME[source]}`}
                </Button>
              ) : (
                <p className="text-[0.9375rem] font-medium text-text-muted">{SOURCE_NAME[source]} isn’t set up on this server yet.</p>
              )}
            </div>
          )}
          {app.on && (
            <>
              <label className="mb-3 flex min-h-12 items-center gap-2.5 rounded-2xl border border-border-strong bg-bg-card px-4 focus-within:border-accent">
                <Search size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                <input type="search" value={words} maxLength={200} onChange={(e) => setWords(e.target.value)} placeholder={`Search ${SOURCE_NAME[source]}`} aria-label={`Search ${SOURCE_NAME[source]}`} className="min-w-0 flex-1 bg-transparent text-base focus:outline-none" />
              </label>
              {error && <p role="alert" className="px-1 py-6 text-center text-[0.9375rem] text-text-muted">{sayError(error, 'That didn’t work. Please try again.')}</p>}
              {!error && !found && isFetching && <p className="py-6 text-center text-[0.9375rem] text-text-muted">Looking…</p>}
              {!error && found?.length === 0 && <p className="py-6 text-center text-[0.9375rem] text-text-muted">{q ? `Nothing in ${SOURCE_NAME[source]} matches “${q}”.` : 'Nothing recent here.'}</p>}
              {!error && !!found?.length && (
                <>
                  {!q && <p className="mb-1 px-1 text-[0.8125rem] font-medium text-text-muted">Latest</p>}
                  <ul className={`divide-y divide-border ${isFetching ? 'opacity-60' : ''}`}>
                    {found.map((f) => (
                      <li key={f.id}>
                        <button type="button" onClick={() => setOpen(f)} className="pressable block w-full px-1 py-3 text-left">
                          <span className="flex items-baseline gap-3">
                            <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">{f.title}</span>
                            {f.date && <span className="flex-shrink-0 text-[0.8125rem] text-text-faint">{shortDate(f.date.slice(0, 10))}</span>}
                          </span>
                          {f.who && <span className="block truncate text-[0.8125rem] text-text-muted">{f.who}</span>}
                          {f.text && <span className="mt-0.5 line-clamp-2 text-[0.875rem] leading-snug text-text-muted">{f.text}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <button type="button" onClick={() => setLeaving(true)} className="pressable mt-6 h-11 self-center px-3 text-[0.875rem] text-text-muted">
                {app.who ? `${app.who} · ` : ''}Disconnect {SOURCE_NAME[source]}
              </button>
            </>
          )}
        </>
      )}
      {open && <Keep found={open} onClose={() => setOpen(null)} />}
      {leaving && (
        <ConfirmDialog
          title={`Disconnect ${SOURCE_NAME[source]}?`}
          message={`Nothing in ${SOURCE_NAME[source]} changes, and what you saved from it stays.`}
          confirmLabel="Disconnect"
          busy={off.isPending}
          onCancel={() => setLeaving(false)}
          onConfirm={() => off.mutate(source, { onSettled: () => setLeaving(false) })}
        />
      )}
    </div>
  )
}

function Keep({ found, onClose }: { found: Found; onClose: () => void }) {
  const navigate = useNavigate()
  const { data: spaces = [] } = useInitiatives()
  const note = useCreateNote()
  const todo = useCreateItem()
  const [space, setSpace] = useState('')
  const [what, setWhat] = useState(todoFrom(found))
  const [reading, setReading] = useState(false)
  const initiative_id = space ? Number(space) : null
  const busy = reading || note.isPending || todo.isPending

  async function asNote() {
    setReading(true)
    try {
      const { text } = await wholeOf(found)
      const made = await note.mutateAsync({ raw_text: noteFrom(found, text), initiative_id })
      onClose()
      toast('Saved as a note')
      if (made.id > 0) navigate(`/note/${made.id}`)
    } catch (e) {
      toast(sayError(e, 'That couldn’t be saved. Please try again.'))
    } finally {
      setReading(false)
    }
  }
  const asTodo = () => todo.mutate({ description: what.trim(), list_id: null, initiative_id }, { onSuccess: () => { onClose(); toast('Added to your to-dos') } })

  return (
    <Sheet onClose={onClose} title={found.title} tall drawer>
      <p className="text-[0.875rem] text-text-muted">{[found.who, found.date && shortDate(found.date.slice(0, 10))].filter(Boolean).join(' · ')}</p>
      {found.text && <p className="mt-3 text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{found.text}</p>}
      {/^https:\/\//.test(found.url) && (
        <a href={found.url} target="_blank" rel="noreferrer" className="pressable mt-2 inline-flex h-11 items-center gap-1.5 text-[0.9375rem] font-medium text-accent">
          <ExternalLink size={16} strokeWidth={2} /> Open in {SOURCE_NAME[found.source]}
        </a>
      )}
      <div className="mt-3 flex flex-col gap-3 border-t border-border pt-4">
        <label className="text-[0.875rem] text-text-muted">
          Space
          <Select value={space} onChange={(e) => setSpace(e.target.value)} className="mt-1 w-full">
            <option value="">None</option>
            {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </label>
        <label className="text-[0.875rem] text-text-muted">
          To-do
          <input value={what} maxLength={400} onChange={(e) => setWhat(e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-border-strong bg-bg-card px-3.5 text-base text-text focus:border-accent focus:outline-none" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Button disabled={busy} onClick={asNote}><NotebookText size={17} strokeWidth={2} /> {reading || note.isPending ? 'Saving…' : 'Save as note'}</Button>
          <Button variant="primary" disabled={busy || !what.trim()} onClick={asTodo}><CircleCheckBig size={17} strokeWidth={2} /> Add to-do</Button>
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-text-muted">Once saved it is like anything else you write here: unless the space is Private, AI can read it to answer your questions.</p>
      </div>
    </Sheet>
  )
}
