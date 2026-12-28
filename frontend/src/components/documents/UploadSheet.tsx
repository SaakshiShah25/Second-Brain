import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Camera, Check, FileUp, Loader2, Lock, Sparkles } from 'lucide-react'
import { uploadDocument, useDocuments, useRefreshDocuments, type DocumentItem } from '../../api/documents'
import { docName } from '../../lib/documentShare'
import Button from '../Button'
import { Input } from '../fields'
import { ListGroup, ListRow } from '../ListGroup'
import Sheet from '../Sheet'
import DocThumb from './DocThumb'
import DocumentSheet from './DocumentSheet'
import { sayError } from '../../lib/plainWords'

const ACCEPT = 'image/*,application/pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv'
const MAX_BYTES = 15 * 1024 * 1024

interface Item {
  key: number
  file: File
  words: string
  locked: boolean
  status: 'waiting' | 'sending' | 'done' | 'error'
  doc?: DocumentItem
  error?: string
}

let nextKey = 1
const asItem = (file: File): Item => ({
  key: nextKey++, file, words: '', locked: true,
  status: file.size > MAX_BYTES ? 'error' : 'waiting', error: file.size > MAX_BYTES ? 'Too big. Files can be up to 15 MB' : undefined,
})

// Add files. For each one: what it is, in your own words, and whether it may be read or just kept locked.
export default function UploadSheet({ onClose, files = [], spaceId = null }: { onClose: () => void; files?: File[]; spaceId?: number | null }) {
  const refresh = useRefreshDocuments()
  const { data } = useDocuments()
  const chooser = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<Item[]>(() => files.map(asItem))
  const [openId, setOpenId] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const change = (key: number, fields: Partial<Item>) => alive.current && setItems((all) => all.map((i) => (i.key === key ? { ...i, ...fields } : i)))
  const latest = (d: DocumentItem) => data?.documents.find((x) => x.id === d.id) ?? d
  const waiting = items.filter((i) => i.status === 'waiting' || (i.status === 'error' && i.file.size <= MAX_BYTES))
  const opened = data?.documents.find((d) => d.id === openId)
  const canRead = (f: File) => /word|presentation|sheet|text\//.test(f.type) || (!!data?.reads_pictures && /^image\/|pdf$/.test(f.type))

  async function keep() {
    setSending(true)
    for (const item of waiting) {
      change(item.key, { status: 'sending', error: undefined })
      try {
        change(item.key, { status: 'done', doc: await uploadDocument(item.file, { locked: item.locked, words: item.words.trim(), spaceId }) })
      } catch (e) {
        change(item.key, { status: 'error', error: sayError(e, 'That didn’t go through') })
      }
    }
    refresh()
    if (alive.current) setSending(false)
  }

  return (
    <>
      <Sheet onClose={sending ? undefined : onClose} title="Add documents" tall>
        {data && !data.ready ? (
          <p className="py-6 text-[0.9375rem] leading-relaxed text-text-muted">Documents aren’t switched on yet. They will be soon.</p>
        ) : items.length === 0 ? (
          <>
            <p className="mb-4 text-[0.9375rem] leading-relaxed text-text-muted">Put it in once and ask for it any time: “my passport and Mom’s PAN card”. Every file is encrypted.</p>
            <ListGroup>
              <ListRow icon={Camera} label="Take a photo" detail="A card or a paper" chevron onClick={() => camera.current?.click()} />
              <ListRow icon={FileUp} label="Choose files" detail="Photos, PDFs, Word, Excel · up to 15 MB each" chevron onClick={() => chooser.current?.click()} />
            </ListGroup>
          </>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {items.map((i) => (
                <li key={i.key} className="rounded-2xl border border-border p-3.5">
                  {i.doc ? (
                    <button type="button" onClick={() => setOpenId(i.doc!.id)} className="pressable flex w-full items-center gap-3 text-left">
                      <DocThumb doc={latest(i.doc)} className="h-11 w-11 flex-shrink-0 rounded-xl" iconSize={20} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.9375rem] font-semibold">{docName(latest(i.doc))}</span>
                        <span className="block text-[0.8125rem] text-text-muted">{latest(i.doc).locked ? 'Locked' : 'Filed'} · tap to change or add an expiry date</span>
                      </span>
                      <Check size={18} strokeWidth={2.4} className="text-success" />
                    </button>
                  ) : (
                    <>
                      <p className="mb-2 flex items-center gap-2 text-[0.8125rem] text-text-muted">
                        {i.status === 'sending' ? <Loader2 size={14} className="animate-spin" /> : i.status === 'error' ? <AlertCircle size={14} className="text-danger" /> : null}
                        <span className="min-w-0 truncate">{i.file.name}</span>
                      </p>
                      {i.error && <p role="alert" className="mb-2 text-[0.8125rem] text-danger">{i.error}</p>}
                      {i.file.size <= MAX_BYTES && (
                        <fieldset disabled={sending}>
                          <Input aria-label={`What is ${i.file.name}?`} value={i.words} maxLength={200} placeholder="What is it? e.g. Mom’s passport" onChange={(e) => change(i.key, { words: e.target.value })} />
                          <div className="mt-2.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="May it be read?">
                            <Choice on={i.locked} icon={Lock} label="Just keep it locked" detail="No AI sees it" onClick={() => change(i.key, { locked: true })} />
                            <Choice on={!i.locked} icon={Sparkles} label="Read and file it" detail={canRead(i.file) ? 'AI names it and finds dates' : 'Named from your words'} onClick={() => change(i.key, { locked: false })} />
                          </div>
                        </fieldset>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex gap-2">
              <Button className="flex-1" disabled={sending} onClick={() => chooser.current?.click()}>Add more</Button>
              {waiting.length > 0 ? (
                <Button variant="primary" className="flex-1" disabled={sending} onClick={keep}>{sending ? 'Saving…' : waiting.length === 1 ? 'Save it' : `Save ${waiting.length}`}</Button>
              ) : (
                <Button variant="primary" className="flex-1" disabled={sending} onClick={onClose}>Done</Button>
              )}
            </div>
          </>
        )}
        {[{ ref: chooser, multiple: true, accept: ACCEPT, capture: undefined }, { ref: camera, multiple: false, accept: 'image/*', capture: 'environment' as const }].map((p, n) => (
          <input
            key={n}
            ref={p.ref}
            type="file"
            multiple={p.multiple}
            accept={p.accept}
            capture={p.capture}
            className="hidden"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []).map(asItem)
              setItems((all) => [...all, ...picked])
              e.target.value = ''
            }}
          />
        ))}
      </Sheet>
      {opened && <DocumentSheet doc={opened} onClose={() => setOpenId(null)} />}
    </>
  )
}

function Choice({ on, icon: Icon, label, detail, onClick }: { on: boolean; icon: typeof Lock; label: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={`pressable rounded-xl border p-2.5 text-left ${on ? 'border-accent bg-accent-soft' : 'border-border-strong'}`}>
      <span className={`flex items-center gap-1.5 text-[0.8125rem] font-semibold ${on ? 'text-accent' : ''}`}>
        <Icon size={14} strokeWidth={2.2} className="flex-shrink-0" /> {label}
      </span>
      <span className="mt-0.5 block text-[0.75rem] leading-snug text-text-muted">{detail}</span>
    </button>
  )
}
