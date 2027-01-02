import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMeetings, type MeetingRow } from '../api/meetings'
import Button from '../components/Button'
import PageHeader from '../components/PageHeader'
import StartMeetingSheet from '../components/meetings/StartMeetingSheet'
import { friendlyDate } from '../lib/dates'
import { canRecordMeetings, useMeetingRecorder } from '../lib/meetingRecorder'
import { KindTile } from '../components/IconTile'

const STATE: Partial<Record<MeetingRow['status'], string>> = { recording: 'Not finished', working: 'Writing the page…', empty: 'Nothing was heard', failed: 'The page couldn’t be written' }
export const minutes = (seconds: number) => (seconds < 60 ? 'under a minute' : `${Math.round(seconds / 60)} min`)

export default function MeetingsPage() {
  const { data } = useMeetings()
  const { phase } = useMeetingRecorder()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [starting, setStarting] = useState(params.get('record') === '1') // the app icon's own menu
  const rows = data?.meetings ?? []
  return (
    <div>
      <PageHeader
        title="My meetings"
        backTo="/you"
        actions={data?.ready && rows.length > 0 && canRecordMeetings() && phase === 'idle' ? <Button size="sm" variant="primary" onClick={() => setStarting(true)}>Record</Button> : undefined}
      />
      {!data && <p className="text-[0.9375rem] text-text-muted">Loading…</p>}
      {data && !data.ready && <p className="text-[0.9375rem] text-text-muted">Meetings aren’t switched on for this app yet.</p>}
      {data?.ready && rows.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-bg-card px-6 py-10 text-center">
          <KindTile kind="meeting" />
          <p className="max-w-sm text-[0.9375rem] leading-relaxed text-text-muted">Record a conversation. You get one page: what was said, what was decided, what you promised and what they promised.</p>
          {canRecordMeetings() ? <Button variant="primary" disabled={phase !== 'idle'} onClick={() => setStarting(true)}>Record a meeting</Button> : <p className="text-[0.875rem] text-text-faint">This browser can’t record.</p>}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {rows.map((m) => (
          <li key={m.id}>
            <button type="button" onClick={() => navigate(`/meetings/${m.id}`)} className="pressable flex w-full items-center gap-3 rounded-2xl border border-border bg-bg-card px-4 py-3 text-left">
              <KindTile kind="meeting" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.9375rem] font-semibold">{m.title}</span>
                <span className="block truncate text-[0.8125rem] text-text-muted">
                  {[friendlyDate(m.date), minutes(m.seconds), m.people.map((p) => p.name.split(' ')[0]).join(', '), m.place].filter(Boolean).join(' · ')}
                </span>
                {STATE[m.status] && <span className="block text-[0.8125rem] font-medium text-accent">{STATE[m.status]}</span>}
              </span>
              <ChevronRight size={17} className="flex-shrink-0 text-text-faint" />
            </button>
          </li>
        ))}
      </ul>
      {starting && data?.ready && canRecordMeetings() && phase === 'idle' && <StartMeetingSheet onClose={() => (setStarting(false), setParams({}, { replace: true }))} />}
    </div>
  )
}
