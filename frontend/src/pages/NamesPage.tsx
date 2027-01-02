import { useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import { useAddHidden, useHiddenNames, useHideNames, useRemoveHidden } from '../api/apps'
import Button from '../components/Button'
import PageHeader from '../components/PageHeader'
import { Toggle } from '../components/ListGroup'

// What an AI reads instead of each name. The list is the person's own: shown to nobody else, and kept encrypted.
export default function NamesPage() {
  const { data, isError, refetch } = useHiddenNames()
  const hide = useHideNames()
  const add = useAddHidden()
  const remove = useRemoveHidden()
  const [word, setWord] = useState('')
  return (
    <div className="max-w-xl">
      <PageHeader title="Names hidden from AI" backTo="/settings" backLabel="Settings" />
      {isError && !data && (
        <p className="text-[0.9375rem] text-text-muted">
          Couldn’t load this. <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">Try again</button>
        </p>
      )}
      {data && !data.ready && <p className="text-[0.9375rem] text-text-muted">This isn’t switched on for this server yet.</p>}
      {data?.ready && (
        <>
          <div className="mb-3 flex items-center gap-4 rounded-2xl border border-border bg-bg-card p-4">
            <p className="flex-1 text-[0.9375rem] font-medium">Hide names, phone numbers and email addresses</p>
            <Toggle on={data.on} label="Hide names, phone numbers and email addresses" onChange={() => !hide.isPending && hide.mutate(!data.on)} />
          </div>
          <p className="mb-6 px-1 text-[0.875rem] leading-relaxed text-text-muted">
            Before your words go to an AI, each one is swapped for a stand-in. The answer is swapped back before you see it. Two things can’t be hidden: a name you haven’t saved under People or added here, and what is said in a recording or shown in a picture.
          </p>
          {data.on && (
            <>
              <form
                className="mb-4 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (word.trim()) add.mutate(word, { onSuccess: () => setWord('') })
                }}
              >
                <input value={word} maxLength={60} onChange={(e) => setWord(e.target.value)} placeholder="Add a name, company or project" aria-label="A word to hide" className="h-11 min-w-0 flex-1 rounded-xl border border-border-strong bg-bg-card px-3.5 text-base focus:border-accent focus:outline-none" />
                <Button type="submit" disabled={!word.trim() || add.isPending}>Hide</Button>
              </form>
              {data.names.length === 0 && <p className="px-1 text-[0.9375rem] text-text-muted">Nobody saved yet. People you mention in your notes are added by themselves.</p>}
              <ul className="divide-y divide-border">
                {data.names.map((n) => (
                  <li key={n.alias} className="flex min-h-12 items-center gap-2.5 px-1">
                    <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{n.value}</span>
                    <ArrowRight size={15} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                    <span className="w-24 flex-shrink-0 text-[0.9375rem] text-text-muted">{n.alias}</span>
                    {n.kind === 'own' ? (
                      <button type="button" aria-label={`Stop hiding ${n.value}`} disabled={remove.isPending} onClick={() => remove.mutate(n.alias)} className="pressable -mr-2 flex h-11 w-11 items-center justify-center text-text-muted">
                        <X size={17} strokeWidth={2} />
                      </button>
                    ) : (
                      <span className="w-9" />
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  )
}
