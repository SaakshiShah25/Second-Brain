import { useState } from 'react'
import { ExternalLink, Link2 } from 'lucide-react'
import { useLinkWhy, type LinkCardData } from '../api/documents'
import Button from './Button'
import { Input } from './fields'

const VERB: Record<string, string> = { watch: 'Watch', listen: 'Listen', read: 'Read', buy: 'Open', visit: 'Open' }
export const linkFacts = (l: Pick<LinkCardData, 'source' | 'minutes' | 'by'>) => [l.source, l.minutes ? `${l.minutes} min` : '', l.by ? `from ${l.by}` : ''].filter(Boolean).join(' · ')

// The picture comes from the site itself; it is asked for without saying which page wanted it.
export function LinkPicture({ src, className }: { src: string | null; className: string }) {
  const [failed, setFailed] = useState(false)
  return src && !failed ? (
    <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className} object-cover`} />
  ) : (
    <span className={`${className} flex items-center justify-center bg-accent-soft text-accent`}>
      <Link2 size={22} strokeWidth={1.9} />
    </span>
  )
}

export function OpenLink({ url, kind, className = '' }: { url: string; kind?: string | null; className?: string }) {
  if (!/^https?:\/\//i.test(url)) return null
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={`pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-accent-soft px-3.5 text-[0.8125rem] font-semibold text-accent ${className}`}>
      <ExternalLink size={14} strokeWidth={2.2} /> {VERB[kind ?? ''] ?? 'Open'}
    </a>
  )
}

// A link just saved: its picture and title, and one box for why you want it ("Rohan said watch this").
export default function LinkCard({ link, askWhy = false, onSaved }: { link: LinkCardData; askWhy?: boolean; onSaved?: () => void }) {
  const why = useLinkWhy()
  const [words, setWords] = useState('')
  const now = why.data ? { ...link, ...why.data.link, list: link.list } : link
  return (
    <div className="mt-3 max-w-md overflow-hidden rounded-2xl border border-border bg-bg-card shadow-card">
      <div className="flex gap-3 p-3">
        <LinkPicture src={now.image} className="h-20 w-28 flex-shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold">{now.title}</p>
          <p className="mt-0.5 truncate text-[0.8125rem] text-text-muted">{linkFacts(now)}</p>
          {now.why && <p className="mt-1 line-clamp-2 text-[0.8125rem] text-text-muted">“{now.why}”</p>}
        </div>
      </div>
      <div className="flex items-center gap-2 px-3 pb-3">
        <OpenLink url={now.url} kind={now.kind} />
      </div>
      {askWhy && !now.why && (
        <form
          className="flex gap-2 border-t border-border p-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (words.trim()) why.mutate({ taskId: link.task_id, text: words.trim() }, { onSuccess: onSaved })
          }}
        >
          <Input aria-label="Why do you want this?" placeholder="Why? e.g. Rohan said watch this" value={words} maxLength={300} onChange={(e) => setWords(e.target.value)} />
          <Button type="submit" variant="primary" disabled={!words.trim() || why.isPending}>Add</Button>
        </form>
      )}
    </div>
  )
}
