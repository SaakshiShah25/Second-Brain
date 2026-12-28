import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Smartphone } from 'lucide-react'
import { addPhoneSpace, phoneSpacesWork, usePhoneSpaces } from '../../lib/phoneSpaces'
import { matchesAll } from '../../lib/search'
import Button from '../Button'
import Sheet from '../Sheet'
import { Input, Label } from '../fields'
import BackupSheet from './BackupSheet'
import { sayError } from '../../lib/plainWords'

const COUNT = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Under the other spaces: those that exist only on this phone. */
export default function OnThisPhone() {
  const { spaces, status } = usePhoneSpaces()
  const navigate = useNavigate()
  const [sheet, setSheet] = useState<'new' | 'backup' | null>(null)
  if (!phoneSpacesWork) return null
  return (
    <section className="mt-6" aria-label="Only on this phone">
      <div className="mb-2 flex items-center justify-between gap-3 px-1">
        <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">Only on this phone</h2>
        {status === 'open' && <button type="button" onClick={() => setSheet('backup')} className="pressable text-[0.8125rem] font-medium text-accent">Backup</button>}
      </div>
      {status === 'broken' && <p className="px-1 text-[0.875rem] text-text-muted">The spaces kept on this phone couldn’t be opened. Nothing was changed. Close the app and open it again.</p>}
      {status === 'open' && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
          {spaces.map((s) => {
            const open = s.items.filter((i) => i.kind === 'todo' && !i.done).length
            const notes = s.items.filter((i) => i.kind === 'note').length
            return (
              <button key={s.id} type="button" onClick={() => navigate(`/phone-spaces/${s.id}`)} className="pressable flex min-h-[7rem] flex-col rounded-3xl border border-border bg-bg-card p-3.5 text-left shadow-card">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-bg-elevated text-text-muted"><Smartphone size={18} strokeWidth={2.1} /></span>
                <span className="mt-2.5 line-clamp-2 text-[1.0625rem] font-semibold leading-tight tracking-tight">{s.name}</span>
                <span className="mt-auto pt-2 text-[0.8125rem] text-text-muted">{open || notes ? [open && COUNT(open, 'to-do', 'to-dos'), notes && COUNT(notes, 'note', 'notes')].filter(Boolean).join(' · ') : 'Empty'}</span>
              </button>
            )
          })}
          <button type="button" onClick={() => setSheet('new')} className="pressable flex min-h-[7rem] flex-col items-center justify-center gap-1.5 rounded-3xl border-2 border-dashed border-border-strong p-3.5 text-center text-text-muted">
            <Plus size={22} strokeWidth={2} />
            <span className="text-[0.875rem] font-semibold">New space only here</span>
          </button>
        </div>
      )}
      {sheet === 'new' && <NewPhoneSpace onClose={() => setSheet(null)} />}
      {sheet === 'backup' && <BackupSheet onClose={() => setSheet(null)} />}
    </section>
  )
}

function NewPhoneSpace({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    try {
      navigate(`/phone-spaces/${await addPhoneSpace(name.trim())}`)
    } catch (err) {
      setError(sayError(err, 'It couldn’t be kept on this phone.'))
    }
  }
  return (
    <Sheet onClose={onClose} title="A space only on this phone">
      <form onSubmit={submit} className="flex flex-col gap-3.5">
        <p className="text-[0.9375rem] leading-relaxed text-text-muted">Nothing in it leaves this phone: not to our server, not to an AI, not to a connected app.</p>
        <p className="rounded-2xl bg-accent-soft p-3.5 text-[0.875rem] leading-relaxed">
          <strong className="font-semibold">It is lost with the phone.</strong> We have no copy. If you lose the phone, remove the app or clear its data, it is gone, unless you made a backup file. It isn’t on your other devices, and it can’t remind you.
        </p>
        <div>
          <Label>Name</Label>
          <Input autoFocus value={name} maxLength={60} placeholder="e.g. Diary" onChange={(e) => setName(e.target.value)} />
        </div>
        {error && <p className="text-[0.8125rem] text-danger">{error}</p>}
        <div className="flex gap-2">
          <Button type="button" className="flex-1" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" className="flex-1" disabled={!name.trim()}>I understand, create</Button>
        </div>
      </form>
    </Sheet>
  )
}

/** What the search on the Spaces page finds in them. The search runs here, on the phone. */
export function PhoneHits({ words }: { words: string[] }) {
  const { spaces } = usePhoneSpaces()
  const navigate = useNavigate()
  const hits = spaces.flatMap((s) => s.items.filter((i) => matchesAll(words, [i.text, s.name])).map((i) => ({ s, i }))).slice(0, 30)
  if (!hits.length) return null
  return (
    <section className="mb-5">
      <h3 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">Only on this phone</h3>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
        {hits.map(({ s, i }) => (
          <button key={i.id} type="button" onClick={() => navigate(`/phone-spaces/${s.id}?open=${i.id}`)} className="pressable block w-full px-4 py-3 text-left">
            <span className="line-clamp-2 text-[0.9375rem]">{i.text}</span>
            <span className="block truncate text-[0.8125rem] text-text-muted">{i.kind === 'todo' ? 'To-do' : 'Note'} in {s.name}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function usePhoneHitCount(words: string[]) {
  const { spaces } = usePhoneSpaces()
  return words.length ? spaces.reduce((n, s) => n + s.items.filter((i) => matchesAll(words, [i.text, s.name])).length, 0) : 0
}
