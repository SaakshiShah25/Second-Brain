import { useState } from 'react'
import { useMeetingMinutes, type MeetingPerson } from '../../api/meetings'
import { startMeeting, useMeetingRecorder } from '../../lib/meetingRecorder'
import Button from '../Button'
import Sheet from '../Sheet'
import PeoplePicker from './PeoplePicker'

// Before recording: who and where, if you like, and a reminder to ask first. Every time, because it is every time a different room.
export default function StartMeetingSheet({ spaceId = null, people: coming = [], place: where = '', onClose }: { spaceId?: number | null; people?: MeetingPerson[]; place?: string; onClose: () => void }) {
  const { problem } = useMeetingRecorder()
  const { data: minutes, isError } = useMeetingMinutes()
  const [people, setPeople] = useState<MeetingPerson[]>(coming)
  const [place, setPlace] = useState(where)
  const [starting, setStarting] = useState(false)
  const none = minutes?.left === 0

  async function start() {
    setStarting(true)
    const ok = await startMeeting({ place: place.trim(), personIds: people.flatMap((p) => (p.id === null ? [] : [p.id])), names: people.flatMap((p) => (p.id === null ? [p.name] : [])), spaceId })
    setStarting(false)
    if (ok) onClose()
  }

  return (
    <Sheet onClose={onClose} title="Record a meeting" tall>
      {isError && <p role="alert" className="mb-4 text-[0.9375rem] text-text-muted">Meetings aren’t switched on yet, or there is no connection. Nothing would be saved.</p>}
      <p className="mb-1.5 text-[0.875rem] font-medium text-text-muted">Who’s there? (optional)</p>
      <PeoplePicker value={people} onChange={setPeople} />
      <label className="mt-4 block">
        <span className="mb-1.5 block text-[0.875rem] font-medium text-text-muted">Where? (optional)</span>
        <input value={place} maxLength={80} onChange={(e) => setPlace(e.target.value)} placeholder="Third Wave, Zoom, home…" className="h-11 w-full rounded-xl border border-border-strong bg-bg px-3 text-[0.9375rem]" />
      </label>
      <div className="mt-4 rounded-2xl bg-bg-elevated p-3.5 text-[0.875rem] leading-relaxed text-text-muted">
        <p><strong className="font-semibold text-text">Ask everyone first.</strong> In many places you need their yes to record.</p>
        <p className="mt-1.5">Keep the screen on and the app open: a browser stops recording when the phone locks. The sound is turned into words by our AI provider and never stored on our server.</p>
      </div>
      {problem && <p role="alert" className="mt-3 text-[0.875rem] text-danger">{problem}</p>}
      <Button variant="primary" size="lg" block className="mt-4" disabled={starting || none || isError} onClick={start}>
        <span className="h-2.5 w-2.5 rounded-full bg-current" /> {starting ? 'Starting…' : 'Everyone knows. Start recording'}
      </Button>
      {minutes && minutes.left !== null && (
        <p className="mt-2 text-center text-[0.8125rem] text-text-faint">{none ? 'This month’s meeting time is used up.' : `${minutes.left} minutes left this month`}</p>
      )}
    </Sheet>
  )
}
