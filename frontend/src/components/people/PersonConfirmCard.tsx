import { useAnswerPerson } from '../../api/people'
import Button from '../Button'

// A fixed fact (a birthday, an anniversary, where someone is from) is never written over quietly: when a note says
// something different, this asks. "Keep" leaves what was saved.
export default function PersonConfirmCard({ question, onAnswered }: { question: { pending_id: number; text?: string }; onAnswered?: () => void }) {
  const answer = useAnswerPerson()
  const send = (action: 'update' | 'dismiss') => answer.mutate({ pendingId: question.pending_id, action }, { onSuccess: () => onAnswered?.() })
  return (
    <div className="rounded-xl bg-bg-elevated p-3">
      <p className="text-[0.9375rem] leading-snug">{question.text}</p>
      <div className="mt-2.5 flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => send('dismiss')}>
          Keep as is
        </Button>
        <Button size="sm" disabled={answer.isPending} onClick={() => send('update')}>
          Update
        </Button>
      </div>
    </div>
  )
}
