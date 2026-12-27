import type { ReactNode } from 'react'
import type { Choice, ConnectionOptions } from '../../api/connections'
import { getInitiativeStyle } from '../../lib/initiativeStyle'
import { Toggle } from '../ListGroup'
import Segmented from '../Segmented'

// What a connected app may see and do. Asked when it is connected, and changed later in Settings.
export default function ChoiceFields({ options, value, onChange }: { options: ConnectionOptions; value: Choice; onChange: (c: Choice) => void }) {
  const toggle = (id: number) => onChange({ ...value, all_spaces: false, spaces: value.spaces.includes(id) ? value.spaces.filter((x) => x !== id) : [...value.spaces, id] })
  return (
    <div className="flex flex-col gap-5">
      <fieldset>
        <legend className="mb-1.5 text-[0.875rem] font-medium text-text-muted">What it may see</legend>
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {options.spaces.map((s) => (
            <Tick key={s.id} name={s.name} on={value.all_spaces || value.spaces.includes(s.id)} onClick={() => (value.all_spaces ? onChange({ ...value, all_spaces: false, spaces: options.spaces.map((x) => x.id).filter((x) => x !== s.id) }) : toggle(s.id))}
              label={<span className="flex items-center gap-2.5"><span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: getInitiativeStyle(s)?.color }} />{s.name}</span>}
              detail={s.sensitive ? 'Looks private' : undefined} />
          ))}
          <Tick on={value.all_spaces || value.others} onClick={() => onChange(value.all_spaces ? { ...value, all_spaces: false, spaces: options.spaces.map((x) => x.id), others: false } : { ...value, others: !value.others })}
            name="Everything in no space" label="Everything in no space" detail="Notes and to-dos you never put anywhere, and what you typed in about people" />
          <Tick on={value.documents} onClick={() => onChange({ ...value, documents: !value.documents })} name="Names of your documents" label="Names of your documents" detail="Never the files, and never the locked ones" />
        </div>
      </fieldset>
      <div>
        <p className="mb-1.5 text-[0.875rem] font-medium text-text-muted">What it may do</p>
        <Segmented value={value.can_write && options.can_write ? 'write' : 'read'} onChange={(v) => onChange({ ...value, can_write: v === 'write' })}
          options={[{ value: 'read', label: 'Only read' }, ...(options.can_write ? [{ value: 'write', label: 'Read, add and change' }] : [])]} />
        {!options.can_write && <p className="mt-1.5 text-[0.8125rem] text-text-faint">Letting an app add and change things comes with Pro.</p>}
      </div>
    </div>
  )
}

function Tick({ on, onClick, label, name, detail }: { on: boolean; onClick: () => void; label: ReactNode; name: string; detail?: string }) {
  return (
    <div className="flex min-h-[3rem] items-center gap-3 px-3.5 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem]">{label}</span>
        {detail && <span className="mt-0.5 block text-[0.8125rem] leading-snug text-text-muted">{detail}</span>}
      </span>
      <Toggle on={on} onChange={onClick} label={name} />
    </div>
  )
}
