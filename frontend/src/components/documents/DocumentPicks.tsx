import { useState } from 'react'
import { Check, Download, FileQuestion, Plus, Share2 } from 'lucide-react'
import { useDocuments, type DocumentGroup, type DocumentItem } from '../../api/documents'
import { docName, download, prefetch, share } from '../../lib/documentShare'
import Button from '../Button'
import DocThumb from './DocThumb'
import DocumentSheet, { ExpiryBadge } from './DocumentSheet'
import UploadSheet from './UploadSheet'
import { needsPin, useUnlock } from './useUnlock'

// The files that answer "my passport and Mom's PAN card": ticked, ready to share or download together.
export default function DocumentPicks({ groups }: { groups: DocumentGroup[] }) {
  const { data } = useDocuments()
  const { guard, sheet } = useUnlock()
  const [ticked, setTicked] = useState<number[]>(() => groups.flatMap((g) => (g.best && g.state === 'ok' ? [g.best] : [])))
  const [openId, setOpenId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  // An answer stays in the chat for days: show each file as it is now, and leave out what was deleted since.
  const now = (d: DocumentItem) => (data ? data.documents.find((x) => x.id === d.id) : d)
  const shown = groups.map((g) => ({ ...g, matches: g.matches.map(now).filter((d) => d !== undefined) }))
  const chosen = [...new Map(shown.flatMap((g) => g.matches).filter((d) => ticked.includes(d.id)).map((d) => [d.id, d])).values()]
  const opened = data?.documents.find((d) => d.id === openId)

  function toggle(d: DocumentItem) {
    setTicked((t) => (t.includes(d.id) ? t.filter((x) => x !== d.id) : [...t, d.id]))
    if (!needsPin(d)) prefetch([d])
  }

  return (
    <div className="mt-3 max-w-md overflow-hidden rounded-2xl border border-border bg-bg-card shadow-card">
      <ul className="divide-y divide-border">
        {shown.map((g, n) =>
          g.matches.length === 0 ? (
            <li key={n} className="flex items-center gap-3 px-3.5 py-3">
              <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-bg-elevated text-text-faint">
                <FileQuestion size={20} strokeWidth={1.8} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] font-medium">{g.label}</span>
                <span className="block text-[0.8125rem] text-text-faint">Not here yet</span>
              </span>
              <button type="button" onClick={() => setAdding(true)} aria-label={`Add ${g.label}`} className="pressable flex h-9 items-center gap-1 rounded-full bg-accent-soft px-3 text-[0.8125rem] font-semibold text-accent">
                <Plus size={14} strokeWidth={2.4} /> Add
              </button>
            </li>
          ) : (
            g.matches.map((d) => (
              <li key={`${n}-${d.id}`} className="flex items-center">
                <button type="button" onClick={() => setOpenId(d.id)} className="pressable flex min-w-0 flex-1 items-center gap-3 py-3 pl-3.5 text-left">
                  <DocThumb doc={d} className="h-11 w-11 flex-shrink-0 rounded-xl" iconSize={20} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-medium">{docName(d)}</span>
                    {d.expiry_date ? <span className="mt-1 block"><ExpiryBadge date={d.expiry_date} /></span> : <span className="block truncate text-[0.8125rem] text-text-faint">{d.file_name}</span>}
                  </span>
                </button>
                <button type="button" role="checkbox" aria-checked={ticked.includes(d.id)} aria-label={docName(d)} onClick={() => toggle(d)} className="pressable flex h-14 w-14 flex-shrink-0 items-center justify-center">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${ticked.includes(d.id) ? 'border-accent bg-accent text-accent-contrast' : 'border-text-faint'}`}>
                    {ticked.includes(d.id) && <Check size={14} strokeWidth={3} />}
                  </span>
                </button>
              </li>
            ))
          ),
        )}
      </ul>
      {shown.some((g) => g.matches.length > 0) && (
        <div className="flex gap-2 border-t border-border p-3">
          <Button variant="primary" size="sm" className="flex-1" disabled={!chosen.length} onClick={() => guard(chosen, () => share(chosen))}>
            <Share2 size={16} strokeWidth={2.2} /> Share{chosen.length > 1 ? ` ${chosen.length}` : ''}
          </Button>
          <Button size="sm" className="flex-1" disabled={!chosen.length} onClick={() => guard(chosen, () => download(chosen))}>
            <Download size={16} strokeWidth={2.2} /> {chosen.length > 1 ? 'Download ZIP' : 'Download'}
          </Button>
        </div>
      )}
      {sheet}
      {opened && <DocumentSheet doc={opened} onClose={() => setOpenId(null)} />}
      {adding && <UploadSheet onClose={() => setAdding(false)} />}
    </div>
  )
}
