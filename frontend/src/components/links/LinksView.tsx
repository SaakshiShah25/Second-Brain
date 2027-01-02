import { useState, type FormEvent } from 'react'
import { useNavigationType } from 'react-router-dom'
import { Play, Plus } from 'lucide-react'
import { useSaveLink } from '../../api/documents'
import { useInitiatives } from '../../api/initiatives'
import { useTasks } from '../../api/tasks'
import type { Task } from '../../api/types'
import { playerFor } from '../../lib/embed'
import { sayError } from '../../lib/plainWords'
import { isSavedLink } from '../../lib/taskLink'
import { taskInitiativeId } from '../../lib/taskOptions'
import Button from '../Button'
import { Input } from '../fields'
import { linkFacts, LinkPicture } from '../LinkCard'
import LinkSheet from './LinkSheet'

const CHIP = 'pressable h-9 flex-shrink-0 rounded-full px-3.5 text-[0.875rem] font-medium'

// Saved links, of one space or of all of them. Paste one to add it; videos and songs play right here.
export default function LinksView({ spaceId, at }: { spaceId?: number; at?: number }) {
  const { data } = useTasks('all')
  const { data: spaces } = useInitiatives()
  const save = useSaveLink()
  const [text, setText] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  const [openId, setOpenId] = useState<number | null>(useNavigationType() === 'POP' ? null : (at ?? null)) // the one that was tapped elsewhere
  const mine = (data?.tasks ?? []).filter((t): t is Task => isSavedLink(t) && (spaceId === undefined || (taskInitiativeId(t) ?? 0) === spaceId))
  const tags = [...new Set(mine.flatMap((t) => t.link!.tags ?? []))].sort((a, b) => a.localeCompare(b))
  const doneCount = mine.filter((t) => t.status === 'done').length
  const rows = mine.filter((t) => (t.status === 'done') === showDone && (!tag || t.link!.tags?.includes(tag))).sort((a, b) => b.id - a.id)
  const opened = mine.find((t) => t.id === openId)

  function add(e: FormEvent) {
    e.preventDefault()
    if (!text.trim() || save.isPending) return
    save.mutate({ text: text.trim(), space_id: spaceId || null }, { onSuccess: () => setText('') })
  }

  return (
    <section aria-label="Links">
      <form onSubmit={add} className="mb-3 flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a link" aria-label="Paste a link to save" inputMode="url" enterKeyHint="done" maxLength={3000} />
        <Button type="submit" variant="primary" disabled={!text.trim() || save.isPending} aria-label="Save link">
          {save.isPending ? '…' : <Plus size={19} strokeWidth={2.3} />}
        </Button>
      </form>
      {save.error && <p className="mb-3 text-[0.875rem] text-danger">{sayError(save.error, "Couldn't save that link.")}</p>}
      {save.data?.known && !save.isPending && <p className="mb-3 text-[0.875rem] text-text-muted">You had already saved that one.</p>}
      {(tags.length > 0 || doneCount > 0) && (
        <div className="no-scrollbar -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4">
          {tags.map((t) => (
            <button key={t} type="button" aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)} className={`${CHIP} ${tag === t ? 'bg-accent-soft text-accent' : 'bg-bg-elevated text-text-muted'}`}>
              {t}
            </button>
          ))}
          {doneCount > 0 && (
            <button type="button" aria-pressed={showDone} onClick={() => setShowDone((v) => !v)} className={`${CHIP} ${showDone ? 'bg-accent-soft text-accent' : 'text-text-muted'}`}>
              Done · {doneCount}
            </button>
          )}
        </div>
      )}
      {data && rows.length === 0 && <p className="px-1 py-6 text-center text-[0.9375rem] text-text-muted">{showDone || tag ? 'Nothing here.' : 'Paste a video, article or place above to keep it here.'}</p>}
      {rows.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card lg:grid lg:grid-cols-2 lg:gap-3 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent">
          {rows.map((t) => {
            const link = t.link!
            const space = spaceId === undefined ? spaces?.find((s) => s.id === taskInitiativeId(t))?.name : undefined
            return (
              <li key={t.id} className="lg:overflow-hidden lg:rounded-2xl lg:border lg:border-border lg:bg-bg-card">
                <button type="button" onClick={() => setOpenId(t.id)} className="pressable flex w-full items-center gap-3 p-3 text-left lg:hover:bg-bg-elevated">
                  <span className="relative h-16 w-24 flex-shrink-0">
                    <LinkPicture src={link.image} className="h-16 w-24 rounded-xl" />
                    {playerFor(link.url) && (
                      <span className="absolute inset-0 m-auto flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white">
                        <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`line-clamp-2 text-[0.9375rem] leading-snug font-medium ${showDone ? 'text-text-muted' : ''}`}>{t.description}</span>
                    <span className="mt-0.5 block truncate text-[0.8125rem] text-text-muted">{[linkFacts(link), space].filter(Boolean).join(' · ')}</span>
                    {t.detail && <span className="block truncate text-[0.8125rem] text-text-faint">“{t.detail}”</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {opened && <LinkSheet key={opened.id} task={opened} onClose={() => setOpenId(null)} />}
    </section>
  )
}
