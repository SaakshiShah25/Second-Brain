import { useEffect, useState } from 'react'
import { CalendarClock, Download, ExternalLink, Lock, LockOpen, Pencil, Share2, Trash2, User } from 'lucide-react'
import { useDeleteDocument, useUpdateDocument, type DocumentItem } from '../../api/documents'
import { friendlyDate, midSentence } from '../../lib/dates'
import { categoryStyle, daysUntil, DOCUMENT_CATEGORIES, EXPIRING_SOON_DAYS, formatSize } from '../../lib/documentCategories'
import { docName, download, openDocument, prefetch, share } from '../../lib/documentShare'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import { Input, Label, Select } from '../fields'
import Sheet from '../Sheet'
import { toast } from '../Toast'
import DocThumb from './DocThumb'
import { needsPin, useUnlock } from './useUnlock'

export function ExpiryBadge({ date }: { date: string | null }) {
  const days = daysUntil(date)
  if (days === null) return null
  const label = days < 0 ? `Expired ${midSentence(friendlyDate(date))}` : days <= EXPIRING_SOON_DAYS ? (days ? `Expires in ${days} day${days === 1 ? '' : 's'}` : 'Expires today') : `Valid till ${friendlyDate(date)}`
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.8125rem] font-medium ${days < 0 ? 'bg-danger/12 text-danger' : days <= EXPIRING_SOON_DAYS ? 'bg-accent-soft text-accent' : 'bg-bg-elevated text-text-muted'}`}>
      <CalendarClock size={13} strokeWidth={2} /> {label}
    </span>
  )
}

// One document: its picture, Share / Download / Open, and its details, which can all be put right.
export default function DocumentSheet({ doc, onClose }: { doc: DocumentItem; onClose: () => void }) {
  const update = useUpdateDocument()
  const remove = useDeleteDocument()
  const { guard, sheet } = useUnlock()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [form, setForm] = useState({ title: doc.title, category: doc.category, owner: doc.owner ?? '', expiry_date: doc.expiry_date ?? '' })
  const cat = categoryStyle(doc.category)
  const closed = needsPin(doc)
  useEffect(() => {
    if (!closed) prefetch([doc])
  }, [doc, closed])

  const action = (label: string, Icon: typeof Share2, run: () => void, primary = false) => (
    <Button variant={primary ? 'primary' : 'secondary'} className="!h-auto flex-col !gap-1 !rounded-2xl py-3" onClick={() => guard([doc], run)}>
      <Icon size={20} strokeWidth={2} /> <span className="text-sm">{label}</span>
    </Button>
  )

  return (
    <Sheet onClose={update.isPending || remove.isPending ? undefined : onClose} drawer>
      {editing ? (
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault()
            update.mutate(
              { id: doc.id, fields: { title: form.title.trim() || doc.title, category: form.category, owner: form.owner.trim() || null, expiry_date: form.expiry_date } },
              { onSuccess: () => { setEditing(false); toast('Saved') } },
            )
          }}
        >
          <h2 className="text-lg font-semibold tracking-tight">Edit details</h2>
          <label>
            <Label>Name</Label>
            <Input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label>
            <Label>Whose is it?</Label>
            <Input value={form.owner} maxLength={60} placeholder="Me, Mom, Rohan" onChange={(e) => setForm({ ...form, owner: e.target.value })} />
          </label>
          <label>
            <Label>Expires on (optional)</Label>
            <Input type="date" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} />
          </label>
          <label>
            <Label>Kind</Label>
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {DOCUMENT_CATEGORIES.map((c) => <option key={c.name}>{c.name}</option>)}
            </Select>
          </label>
          <div className="mt-1 flex gap-2">
            <Button type="button" className="flex-1" onClick={() => setEditing(false)} disabled={update.isPending}>Cancel</Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={update.isPending}>{update.isPending ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      ) : (
        <>
          <button type="button" aria-label={`Open ${docName(doc)}`} onClick={() => guard([doc], () => openDocument(doc))} className="pressable mb-4 block w-full overflow-hidden rounded-2xl border border-border">
            <DocThumb doc={doc} className="h-52 w-full" iconSize={48} />
          </button>
          <div className="mb-2 flex items-start gap-2">
            <h2 className="min-w-0 flex-1 text-[1.375rem] leading-tight font-semibold tracking-tight">{docName(doc)}</h2>
            <button type="button" onClick={() => setEditing(true)} aria-label="Edit details" className="pressable -mt-1.5 -mr-2 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-accent">
              <Pencil size={18} strokeWidth={2} />
            </button>
          </div>
          <div className="mb-4 flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.8125rem] font-medium" style={{ backgroundColor: `${cat.color}1a`, color: cat.color }}>
              <cat.icon size={13} strokeWidth={2} /> {doc.category}
            </span>
            {doc.owner && (
              <span className="inline-flex items-center gap-1 rounded-full bg-bg-elevated px-2.5 py-1 text-[0.8125rem] font-medium text-text-muted">
                <User size={13} strokeWidth={2} /> {doc.owner}
              </span>
            )}
            <ExpiryBadge date={doc.expiry_date} />
          </div>
          {doc.description && <p className="mb-5 text-[0.9375rem] leading-relaxed text-text-muted">{doc.description}</p>}
          <div className="mb-5 grid grid-cols-3 gap-2">
            {action('Share', Share2, () => share([doc]), true)}
            {action('Download', Download, () => download([doc]))}
            {action('Open', ExternalLink, () => openDocument(doc))}
          </div>
          <div className="mb-4 flex items-start gap-3 rounded-2xl border border-border p-4">
            {doc.locked ? <Lock size={18} strokeWidth={2} className="mt-0.5 flex-shrink-0 text-accent" /> : <LockOpen size={18} strokeWidth={2} className="mt-0.5 flex-shrink-0 text-text-faint" />}
            <div className="min-w-0 flex-1 text-[0.875rem] leading-relaxed text-text-muted">
              {doc.in_drive
                ? 'This file is in your Google Drive. Only its name is kept here, and it is fetched when you open it.'
                : doc.locked
                ? 'Locked. No AI has read it, and nothing about it goes to one. You can still ask for it by name.'
                : 'Encrypted, and found when you search or ask. AI may be given its name and summary to answer you.'}
              {!doc.locked && !doc.in_drive && (
                <button type="button" disabled={update.isPending} onClick={() => update.mutate({ id: doc.id, fields: { locked: true } }, { onSuccess: () => toast('Locked') })} className="pressable mt-1 block py-1 font-semibold text-accent">
                  Just keep it locked
                </button>
              )}
            </div>
          </div>
          <p className="px-1 text-[0.8125rem] text-text-faint">
            {doc.file_name}{doc.size_bytes > 0 && ` · ${formatSize(doc.size_bytes)}`} · added {friendlyDate(doc.created_at.slice(0, 10))}
          </p>
          <button type="button" onClick={() => setConfirming(true)} className="pressable mt-4 flex w-full items-center justify-center gap-1.5 py-3 text-[0.9375rem] font-medium text-danger">
            <Trash2 size={17} strokeWidth={2} /> Delete document
          </button>
        </>
      )}
      {sheet}
      {confirming && (
        <ConfirmDialog
          title="Delete this document?"
          message={doc.in_drive ? `“${docName(doc)}” leaves this list. The file stays in your Google Drive.` : `“${docName(doc)}” and its file will be deleted for good${doc.expiry_date ? ', with its renewal reminder' : ''}.`}
          confirmLabel="Delete"
          busy={remove.isPending}
          busyLabel="Deleting…"
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.mutate(doc.id, { onSuccess: () => { setConfirming(false); onClose(); toast('Deleted') } })}
        />
      )}
    </Sheet>
  )
}
