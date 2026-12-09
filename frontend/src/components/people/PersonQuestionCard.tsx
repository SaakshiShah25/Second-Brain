import { useAnswerPerson } from '../../api/people'
import type { CapturedPerson, PersonQuestion } from '../../api/types'
import Button from '../Button'

// "Which Priya did you mean?" - the note is already saved; this only decides whose it is.
export default function PersonQuestionCard({
  question,
  onAnswered,
}: {
  question: PersonQuestion
  // `person` is who it was linked to; undefined when it was skipped.
  onAnswered?: (person?: CapturedPerson) => void
}) {
  const answer = useAnswerPerson()
  const send = (action: 'link' | 'create' | 'dismiss', personId?: number) =>
    answer.mutate({ pendingId: question.pending_id, action, personId }, { onSuccess: (r) => onAnswered?.(r.person) })
  return (
    <div className="rounded-xl bg-bg-elevated p-3">
      <p className="text-[0.9375rem] leading-snug">
        Which <span className="font-bold">{question.name}</span> did you mean?
      </p>
      <div className="mt-2.5 flex flex-col gap-1.5">
        {question.candidates.map((c) => (
          <Button key={c.id} size="sm" block disabled={answer.isPending} onClick={() => send('link', c.id)} className="!justify-start">
            <span className="truncate">{c.name}</span>
            {c.hint && <span className="truncate font-normal text-text-muted">· {c.hint}</span>}
          </Button>
        ))}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => send('dismiss')}>
            Skip
          </Button>
          <Button size="sm" disabled={answer.isPending} onClick={() => send('create')}>
            Someone new
          </Button>
        </div>
      </div>
    </div>
  )
}
