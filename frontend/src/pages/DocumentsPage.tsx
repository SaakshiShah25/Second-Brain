import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, ChevronDown, ChevronRight, FilePlus2, Lock, Plus, Search, Trash2, X } from 'lucide-react'
import { useAddBundle, useBundles, useDeleteBundle, useDocuments, useSearchDocuments, type BundleState, type DocumentItem } from '../api/documents'
import Button from '../components/Button'
import Chip, { ChipRow } from '../components/Chip'
import ConfirmDialog from '../components/ConfirmDialog'
import DocThumb from '../components/documents/DocThumb'
import DocumentPicks from '../components/documents/DocumentPicks'
import DocumentSheet, { ExpiryBadge } from '../components/documents/DocumentSheet'
import UploadSheet from '../components/documents/UploadSheet'
import { Input } from '../components/fields'
import PageHeader from '../components/PageHeader'
import Sheet from '../components/Sheet'
import { daysUntil, DOCUMENT_CATEGORIES, EXPIRING_SOON_DAYS } from '../lib/documentCategories'
import { docName } from '../lib/documentShare'

// Everything kept: ask for files by name, see what is about to expire, and what a visa or a loan still needs.
export default function DocumentsPage() {
  const { data, isLoading, isError, refetch } = useDocuments()
  const { data: checklists } = useBundles()
  const [params, setParams] = useSearchParams()
  const search = useSearchDocuments()
  const [words, setWords] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const all = data?.documents ?? []
  const opened = all.find((d) => d.id === Number(params.get('open')))
  const open = (id: number | null) => setParams(id ? { open: String(id) } : {}, { replace: true })
  const kinds = DOCUMENT_CATEGORIES.filter((c) => all.some((d) => d.category === c.name))
  const soon = all.filter((d) => (daysUntil(d.expiry_date) ?? 999) <= EXPIRING_SOON_DAYS).sort((a, b) => a.expiry_date!.localeCompare(b.expiry_date!))
  const shown = all.filter((d) => !category || d.category === category)

  return (
    <div>
      <PageHeader
        title="My documents"
        backTo="/you"
        subtitle={all.length > 0 ? <span className="inline-flex items-center gap-1"><Lock size={13} strokeWidth={2} /> {all.length} file{all.length === 1 ? '' : 's'}, encrypted</span> : undefined}
        actions={data?.ready && (
          <button type="button" onClick={() => setUploading(true)} aria-label="Add documents" className="pressable flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-contrast">
            <Plus size={20} strokeWidth={2.3} />
          </button>
        )}
      />
      {isLoading && <p className="text-[0.9375rem] text-text-muted">Loading…</p>}
      {isError && <p className="text-[0.9375rem] text-text-muted">Couldn’t load your documents. <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">Try again</button></p>}
      {data && !data.ready && <p className="text-[0.9375rem] leading-relaxed text-text-muted">Documents aren’t switched on yet. They will be soon.</p>}
      {data?.ready && all.length === 0 && (
        <div className="mx-auto max-w-sm py-10 text-center">
          <FilePlus2 size={40} strokeWidth={1.5} className="mx-auto mb-4 text-accent" />
          <p className="text-lg font-semibold tracking-tight">Put it in once, ask for it any time</p>
          <p className="mt-1.5 mb-5 text-[0.9375rem] leading-relaxed text-text-muted">Your passport, Mom’s PAN card, the car insurance. Then just say “my passport and Mom’s PAN card”.</p>
          <Button variant="primary" onClick={() => setUploading(true)}><Plus size={18} strokeWidth={2.3} /> Add documents</Button>
        </div>
      )}
      {all.length > 0 && (
        <>
          <form className="relative mb-4 max-w-xl" onSubmit={(e) => { e.preventDefault(); if (words.trim()) search.mutate(words.trim()) }}>
            <Search size={17} strokeWidth={2} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-text-faint" />
            <input value={words} maxLength={200} onChange={(e) => { setWords(e.target.value); if (!e.target.value) search.reset() }} aria-label="Ask for documents" placeholder="My passport and Mom’s PAN card" enterKeyHint="search" className="h-11 w-full rounded-full border border-border-strong bg-bg-card pr-11 pl-10 text-base focus:outline-none" />
            {words && <button type="button" aria-label="Clear" onClick={() => { setWords(''); search.reset() }} className="pressable absolute top-1 right-1 flex h-9 w-9 items-center justify-center rounded-full text-text-faint"><X size={16} strokeWidth={2.2} /></button>}
          </form>
          {search.data && (
            <section className="mb-6" aria-live="polite">
              <p className="text-[0.9375rem]">{(search.data.answer ?? '').replace(/\*\*/g, '')}</p>
              {search.data.groups.length > 0 && <DocumentPicks key={search.submittedAt} groups={search.data.groups} />}
            </section>
          )}
          {soon.length > 0 && !search.data && (
            <section className="mb-6">
              <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">Needs renewing</h2>
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                {soon.map((d) => (
                  <button key={d.id} type="button" onClick={() => open(d.id)} className="pressable flex w-full items-center gap-3 px-4 py-3 text-left">
                    <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">{docName(d)}</span>
                    <ExpiryBadge date={d.expiry_date} />
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
      {data?.ready && (all.length > 0 || (checklists?.bundles.length ?? 0) > 0) && !search.data && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-[0.875rem] font-semibold text-text-muted">Checklists</h2>
            <button type="button" onClick={() => setChoosing(true)} className="pressable py-1 text-[0.8125rem] font-semibold text-accent">New checklist</button>
          </div>
          {checklists?.bundles.length ? (
            <div className="flex flex-col gap-2.5">{checklists.bundles.map((b) => <Checklist key={b.id} bundle={b} />)}</div>
          ) : (
            <p className="px-1 text-[0.875rem] leading-relaxed text-text-muted">For a visa, a home loan or KYC: see what you have, what is missing and what has expired.</p>
          )}
        </section>
      )}
      {all.length > 0 && !search.data && (
        <>
          {kinds.length > 1 && (
            <ChipRow className="mb-3">
              <Chip active={!category} onClick={() => setCategory(null)}>All</Chip>
              {kinds.map((c) => <Chip key={c.name} active={category === c.name} onClick={() => setCategory(category === c.name ? null : c.name)}>{c.name}</Chip>)}
            </ChipRow>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">{shown.map((d) => <Tile key={d.id} doc={d} onOpen={() => open(d.id)} />)}</div>
        </>
      )}
      {opened && <DocumentSheet doc={opened} onClose={() => open(null)} />}
      {uploading && <UploadSheet onClose={() => setUploading(false)} />}
      {choosing && <NewChecklist templates={checklists?.templates ?? []} onClose={() => setChoosing(false)} />}
    </div>
  )
}

function Tile({ doc, onOpen }: { doc: DocumentItem; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="pressable flex flex-col overflow-hidden rounded-2xl border border-border bg-bg-card text-left shadow-card">
      <DocThumb doc={doc} className="h-28 w-full flex-shrink-0" />
      <span className="block px-3 py-2.5">
        <span className="line-clamp-2 text-[0.875rem] leading-snug font-semibold">{docName(doc)}</span>
        <span className="mt-0.5 block text-[0.75rem] text-text-faint">{doc.category}</span>
      </span>
    </button>
  )
}

function Checklist({ bundle }: { bundle: BundleState }) {
  const remove = useDeleteBundle()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const Arrow = open ? ChevronDown : ChevronRight
  return (
    <div className="rounded-2xl border border-border bg-bg-card p-3.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="pressable flex w-full items-center gap-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-semibold">{bundle.title}</span>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-bg-hover"><span className="block h-full rounded-full bg-accent" style={{ width: `${(bundle.ready / bundle.total) * 100}%` }} /></span>
        </span>
        <span className="text-[0.8125rem] font-medium text-text-muted tabular-nums">{bundle.ready} of {bundle.total}</span>
        <Arrow size={17} strokeWidth={2} className="text-text-faint" />
      </button>
      {open && (
        <>
          <DocumentPicks groups={bundle.groups} />
          <button type="button" onClick={() => setConfirming(true)} className="pressable mt-2 flex items-center gap-1.5 py-1.5 text-[0.8125rem] text-text-faint"><Trash2 size={14} strokeWidth={2} /> Remove this checklist</button>
        </>
      )}
      {confirming && <ConfirmDialog title={`Remove “${bundle.title}”?`} message="Only the checklist goes. Your documents stay." confirmLabel="Remove" busy={remove.isPending} onCancel={() => setConfirming(false)} onConfirm={() => remove.mutate(bundle.id)} />}
    </div>
  )
}

function NewChecklist({ templates, onClose }: { templates: { title: string; items: { type: string | null; label: string; owner: string }[] }[]; onClose: () => void }) {
  const add = useAddBundle()
  const [picked, setPicked] = useState<(typeof templates)[number] | null>(null)
  const [extra, setExtra] = useState('')
  const [out, setOut] = useState<string[]>([])
  if (!picked) {
    return (
      <Sheet onClose={onClose} title="New checklist">
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {[...templates, { title: 'My own', items: [] }].map((t) => (
            <button key={t.title} type="button" onClick={() => setPicked({ ...t, title: t.title === 'My own' ? '' : t.title })} className="pressable flex w-full items-center gap-3 px-4 py-3 text-left">
              <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] font-medium">{t.title}</span>
                <span className="block truncate text-[0.8125rem] text-text-faint">{t.items.map((i) => i.label).join(', ') || 'Start with an empty one'}</span>
              </span>
              <ChevronRight size={17} strokeWidth={2} className="text-text-faint" />
            </button>
          ))}
        </div>
      </Sheet>
    )
  }
  const items = picked.items.filter((i) => !out.includes(i.label))
  return (
    <Sheet onClose={onClose} title="New checklist" tall>
      <Input aria-label="Name" placeholder="Name, e.g. Japan visa" value={picked.title} maxLength={60} onChange={(e) => setPicked({ ...picked, title: e.target.value })} />
      <ul className="my-3 divide-y divide-border overflow-hidden rounded-2xl border border-border">
        {picked.items.map((i) => {
          const on = !out.includes(i.label)
          return (
            <li key={i.label}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => setOut((o) => (on ? [...o, i.label] : o.filter((x) => x !== i.label)))} className="pressable flex w-full items-center gap-3 px-4 py-2.5 text-left text-[0.9375rem]">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${on ? 'border-accent bg-accent text-accent-contrast' : 'border-text-faint'}`}>{on && <Check size={12} strokeWidth={3} />}</span>
                {i.label}
              </button>
            </li>
          )
        })}
      </ul>
      <form className="mb-4 flex gap-2" onSubmit={(e) => {
        e.preventDefault()
        const label = extra.trim()
        if (label && !picked.items.some((i) => i.label.toLowerCase() === label.toLowerCase())) setPicked({ ...picked, items: [...picked.items, { type: null, label, owner: 'Me' }] })
        setExtra('')
      }}>
        <Input aria-label="Add something it needs" placeholder="Add something else" value={extra} maxLength={60} onChange={(e) => setExtra(e.target.value)} />
        <Button type="submit" disabled={!extra.trim()}>Add</Button>
      </form>
      <Button variant="primary" block disabled={!picked.title.trim() || !items.length || add.isPending} onClick={() => add.mutate({ title: picked.title.trim(), items }, { onSuccess: onClose })}>
        {add.isPending ? 'Saving…' : 'Save checklist'}
      </Button>
    </Sheet>
  )
}
