import { useEffect, useRef } from 'react'
import { useBrief } from '../../api/people'
import type { PersonRow } from '../../api/types'
import { sayError } from '../../lib/plainWords'
import Button from '../Button'
import Sheet from '../Sheet'

// A short recap before you meet someone, written from what is saved about them. One AI answer; opening it again while nothing
// has changed costs nothing (people_brief.py).
export default function SummarySheet({ person, onClose }: { person: PersonRow; onClose: () => void }) {
  const brief = useBrief()
  const write = useRef(() => brief.mutate(person.id))
  const begun = useRef(false)
  useEffect(() => {
    if (begun.current) return
    begun.current = true
    write.current()
  }, [])
  const result = brief.data
  return (
    <Sheet onClose={onClose} title={`About ${person.name}`}>
      {brief.isPending && <p role="status" className="py-3 text-[0.9375rem] text-text-muted">Writing a short recap…</p>}
      {brief.error && (
        <div className="py-2">
          <p className="mb-3 text-[0.9375rem] text-text-muted">{sayError(brief.error, "Couldn't write it just now. Please try again.")}</p>
          <Button size="sm" onClick={() => write.current()}>Try again</Button>
        </div>
      )}
      {result && (
        <div className="pb-2">
          <p className="text-[0.9375rem] leading-relaxed">{result.summary}</p>
          {result.points.length > 0 && (
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.9375rem] leading-snug marker:text-text-faint">
              {result.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  )
}
