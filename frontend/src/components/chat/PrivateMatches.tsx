import { Lock } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useInitiatives } from '../../api/initiatives'
import type { PrivateMatch } from '../../api/types'
import { shortDate } from '../../lib/dates'

// Under an answer: what the Private spaces have with the same words. The AI that answered never saw these.
export default function PrivateMatches({ found }: { found: PrivateMatch[] }) {
  const { data: spaces = [] } = useInitiatives()
  const navigate = useNavigate()
  return (
    <div className="mt-3 rounded-2xl border border-border bg-bg-card p-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-[0.8125rem] font-medium text-text-muted">
        <Lock size={13} strokeWidth={2.2} /> Also in your Private spaces, found by words
      </p>
      <ul className="flex flex-col">
        {found.map((x) => (
          <li key={`${x.kind}${x.id}`}>
            <button type="button" onClick={() => navigate(x.kind === 'note' ? `/note/${x.id}` : `/today?open=${x.id}`)} className="pressable block w-full py-1.5 text-left text-[0.875rem] leading-snug">
              <span className="line-clamp-2">{x.text}</span>
              <span className="mt-0.5 block text-[0.75rem] text-text-faint">
                {[spaces.find((s) => s.id === x.space_id)?.name, x.date && shortDate(x.date)].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
