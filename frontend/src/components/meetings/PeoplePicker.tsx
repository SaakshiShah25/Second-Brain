import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { usePeople } from '../../api/people'
import type { MeetingPerson } from '../../api/meetings'

// Who was there: tap people you have, or type a name. Someone new is only a name until it is confirmed.
export default function PeoplePicker({ value, onChange }: { value: MeetingPerson[]; onChange: (p: MeetingPerson[]) => void }) {
  const { data } = usePeople()
  const [text, setText] = useState('')
  const typed = text.trim().toLowerCase()
  const has = (name: string) => value.some((v) => v.name.toLowerCase() === name.toLowerCase())
  const offers = (data?.people ?? [])
    .filter((p) => !value.some((v) => v.id === p.id) && (!typed || p.name.toLowerCase().includes(typed)))
    .sort((a, b) => (b.last_noted ?? '').localeCompare(a.last_noted ?? ''))
    .slice(0, typed ? 5 : 6)
  const isNew = typed.length > 1 && !has(typed) && !(data?.people ?? []).some((p) => p.name.toLowerCase() === typed)
  const add = (p: MeetingPerson) => {
    onChange([...value, p])
    setText('')
  }
  const enter = () => (isNew ? add({ id: null, name: text.trim() }) : offers[0] && typed ? add({ id: offers[0].id, name: offers[0].name }) : undefined)
  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {value.map((p) => (
            <li key={`${p.id}${p.name}`}>
              <button type="button" onClick={() => onChange(value.filter((v) => v !== p))} aria-label={`Remove ${p.name}`} className="pressable flex h-9 items-center gap-1.5 rounded-full bg-accent-soft pl-3.5 pr-2.5 text-[0.875rem] font-medium text-accent">
                {p.name} <X size={14} strokeWidth={2.4} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        value={text}
        maxLength={60}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            enter()
          }
        }}
        placeholder="Type a name"
        aria-label="Add a person"
        className="h-11 w-full rounded-xl border border-border-strong bg-bg px-3 text-[0.9375rem]"
      />
      {(offers.length > 0 || isNew) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {offers.map((p) => (
            <button key={p.id} type="button" onClick={() => add({ id: p.id, name: p.name })} className="pressable h-9 rounded-full border border-border-strong px-3.5 text-[0.875rem]">
              {p.name}
            </button>
          ))}
          {isNew && (
            <button type="button" onClick={() => add({ id: null, name: text.trim() })} className="pressable flex h-9 items-center gap-1 rounded-full border border-dashed border-border-strong px-3 text-[0.875rem]">
              <Plus size={14} strokeWidth={2.4} /> {text.trim()}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
