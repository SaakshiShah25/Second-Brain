import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useMyContext, useSaveContext, type ContextPart } from '../api/apps'
import { useConnections } from '../api/connections'
import Button from '../components/Button'
import PageHeader from '../components/PageHeader'
import { Toggle } from '../components/ListGroup'
import { toast } from '../components/Toast'
import { MCP_URL } from '../lib/mcpUrl'

const PARTS: { id: ContextPart; label: string; detail: string }[] = [
  { id: 'name', label: 'Your first name', detail: '' },
  { id: 'people', label: 'People', detail: 'The ones you mention most, and up to three facts about each' },
  { id: 'spaces', label: 'Names of your spaces', detail: '' },
  { id: 'due', label: 'What is due this week', detail: '' },
]

// What Claude and ChatGPT are told about the person at the start of a chat: written, chosen and seen here, word for word.
export default function ContextPage() {
  const { data, isError, refetch } = useMyContext()
  const { data: connected } = useConnections()
  const save = useSaveContext()
  const [about, setAbout] = useState<string | null>(null)
  const [copied, setCopied] = useState('')
  const saved = data?.about ?? ''
  useEffect(() => {
    if (about !== null && about === saved) setAbout(null)
  }, [about, saved])

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      window.setTimeout(() => setCopied(''), 2000)
    } catch {
      toast('Couldn’t copy it here. Select the text instead.')
    }
  }
  const apps = connected?.connections ?? []
  const icon = (what: string) => (copied === what ? <Check size={16} strokeWidth={2.3} /> : <Copy size={16} strokeWidth={2} />)

  return (
    <div className="max-w-xl">
      <PageHeader title="My context" subtitle="What Claude and ChatGPT know about you before you type." backTo="/you" backLabel="You" />
      {isError && !data && (
        <p className="text-[0.9375rem] text-text-muted">
          Couldn’t load this. <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">Try again</button>
        </p>
      )}
      {data && (
        <>
          <label className="mb-2 block text-[0.9375rem] font-semibold" htmlFor="about">In your own words</label>
          <textarea
            id="about"
            rows={5}
            maxLength={4000}
            disabled={!data.ready}
            value={about ?? saved}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="What you do, what you’re working on, how you like answers"
            className="block w-full resize-y rounded-2xl border border-border-strong bg-bg-card p-4 text-base leading-relaxed focus:border-accent focus:outline-none"
          />
          <p className="mt-1.5 px-1 text-[0.8125rem] text-text-muted">Every app you connect can read this, whichever spaces it may see.</p>
          {about !== null && about !== saved && (
            <Button variant="primary" className="mt-3" disabled={save.isPending} onClick={() => save.mutate({ about }, { onSuccess: () => setAbout(null) })}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
          )}

          <h2 className="mt-7 mb-1 text-[0.9375rem] font-semibold">Also share</h2>
          <ul className="divide-y divide-border">
            {PARTS.map((p) => (
              <li key={p.id} className="flex min-h-14 items-center gap-4 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem]">{p.label}</span>
                  {p.detail && <span className="block text-[0.8125rem] text-text-muted">{p.detail}</span>}
                </span>
                <Toggle on={data.parts[p.id]} label={p.label} onChange={() => data.ready && !save.isPending && save.mutate({ parts: { [p.id]: !data.parts[p.id] } })} />
              </li>
            ))}
          </ul>

          <div className="mt-7 mb-2 flex items-center justify-between">
            <h2 className="text-[0.9375rem] font-semibold">Exactly what they get</h2>
            <button type="button" onClick={() => copy(data.preview, 'context')} className="pressable flex h-10 items-center gap-1.5 text-[0.875rem] font-medium text-accent">
              {icon('context')} {copied === 'context' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="max-h-80 overflow-y-auto rounded-2xl bg-bg-elevated p-4 text-[0.875rem] leading-relaxed whitespace-pre-wrap">{data.preview}</p>
          <p className="mt-1.5 px-1 text-[0.8125rem] leading-relaxed text-text-muted">An app that may see only some spaces gets only what is in those. Private spaces are never in it.</p>

          <h2 className="mt-7 mb-1 text-[0.9375rem] font-semibold">{apps.length ? `Connected: ${[...new Set(apps.map((a) => a.name))].join(', ')}` : 'Connect Claude or ChatGPT'}</h2>
          <ol className="mb-3 list-decimal pl-5 text-[0.9375rem] leading-relaxed text-text-muted">
            <li>Copy the address below.</li>
            <li>In Claude, open Settings, then Connectors, and add a custom connector. In ChatGPT, look for connectors in Settings, if your plan has them.</li>
            <li>Paste the address. You come back here to choose which spaces it may see.</li>
          </ol>
          <Button onClick={() => copy(MCP_URL, 'address')}>
            {icon('address')} {copied === 'address' ? 'Copied' : 'Copy the address'}
          </Button>
          <p className="mt-3 text-[0.8125rem] leading-relaxed text-text-muted">Rather not connect? Copy the text above and paste it at the start of a chat.</p>
        </>
      )}
    </div>
  )
}
