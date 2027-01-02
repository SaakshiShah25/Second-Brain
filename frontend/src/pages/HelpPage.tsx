import { useState } from 'react'
import { ChevronDown, Compass, Smile } from 'lucide-react'
import FeedbackMenu from '../components/FeedbackMenu'
import { useTour } from '../components/TourGate'
import InstallSettings from '../components/InstallSettings'
import { ListGroup, ListRow } from '../components/ListGroup'
import PageHeader from '../components/PageHeader'
import { HELP } from '../lib/helpAnswers'

function Question({ q, a }: { q: string; a: string }) {
  return (
    // One at a time: opening a question closes the one before it.
    <details name="help" className="group border-b border-border last:border-b-0">
      <summary className="pressable flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 text-[0.9375rem] font-medium [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{q}</span>
        <ChevronDown size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint transition-transform group-open:rotate-180" />
      </summary>
      <p className="px-4 pb-4 text-[0.9375rem] leading-relaxed" style={{ color: 'color-mix(in srgb, var(--sb-text) 88%, var(--sb-bg-card))' }}>{a}</p>
    </details>
  )
}

export default function HelpPage() {
  const { startTour } = useTour()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  return (
    <div>
      <PageHeader backTo="/you" backLabel="You" title="Help" />

      {HELP.map((section) => (
        <section key={section.title} className="mb-6">
          <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">{section.title}</h2>
          <div className="overflow-hidden rounded-2xl border border-border bg-bg-card">
            {section.items.map((item) => (
              <Question key={item.q} {...item} />
            ))}
          </div>
        </section>
      ))}

      <ListGroup title="Something else?" footer="We read every message.">
        <ListRow icon={Smile} label="Send feedback" detail="Report a problem, or tell us what is missing" chevron onClick={() => setFeedbackOpen(true)} />
        <ListRow icon={Compass} label="Take the tour again" chevron onClick={() => startTour()} />
        <InstallSettings />
      </ListGroup>
      {feedbackOpen && <FeedbackMenu onClose={() => setFeedbackOpen(false)} />}
    </div>
  )
}
