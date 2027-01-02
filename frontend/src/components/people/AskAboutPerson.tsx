import { useRef, useState } from 'react'
import Words from '../Answer'
import { ArrowUp } from 'lucide-react'
import { useAskPerson } from '../../api/people'
import type { PersonAnswer, PersonRow } from '../../api/types'
import CopyButton from '../CopyButton'
import { Sources } from '../chat/ChatBubble'
import { Input } from '../fields'
import { sayError } from '../../lib/plainWords'

// Ask about one person in your own words. Answered only from what is saved about them (their facts, dates, to-dos and the
// lines of your notes that are about them), the same rule as the chat - and it counts as one of the day's questions.

export default function AskAboutPerson({ person }: { person: PersonRow }) {
  const ask = useAskPerson()
  const [question, setQuestion] = useState('')
  const [thread, setThread] = useState<{ q: string; a: PersonAnswer }[]>([])
  const [error, setError] = useState('')
  const first = person.name.split(' ')[0]

  async function send() {
    const q = question.trim()
    if (q.length < 2 || ask.isPending) return
    setError('')
    try {
      const a = await ask.mutateAsync({ id: person.id, question: q })
      setThread((t) => [{ q, a }, ...t])
      setQuestion('')
    } catch (e) {
      setError(sayError(e, "Couldn't answer that - please try again."))
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <Input autoFocus value={question} maxLength={300} aria-label={`Ask about ${first}`} placeholder={`What does ${first} like?`} onChange={(e) => setQuestion(e.target.value)} />
        <button
          type="submit"
          aria-label="Ask"
          disabled={question.trim().length < 2 || ask.isPending}
          className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast disabled:opacity-40"
        >
          <ArrowUp size={18} strokeWidth={2.4} />
        </button>
      </form>
      {ask.isPending && <p className="text-[0.875rem] text-text-muted">Looking through what you've saved about {first}…</p>}
      {error && <p className="text-[0.8125rem] text-danger">{error}</p>}
      {thread.map((t, i) => (
        <Answer key={thread.length - i} q={t.q} a={t.a} />
      ))}
    </div>
  )
}

function Answer({ q, a }: { q: string; a: PersonAnswer }) {
  const said = useRef<HTMLDivElement>(null)
  return (
    <div className="rounded-2xl border border-border bg-bg-card p-3.5">
      <p className="text-[0.8125rem] font-medium text-text-muted">{q}</p>
      <div ref={said} className="prose-chat mt-1.5 text-[0.9375rem] leading-relaxed text-text">
        <Words>{a.answer}</Words>
      </div>
      {a.sources.length > 0 && <Sources sources={a.sources} />}
      <div className="mt-3 flex">
        <CopyButton label text={a.answer} source={said} />
      </div>
    </div>
  )
}
