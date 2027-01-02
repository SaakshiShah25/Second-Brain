import { useState } from 'react'
import { Bot, CircleHelp, Gauge, Mails, Settings as SettingsIcon, ShieldCheck, Smile } from 'lucide-react'
import { Link } from 'react-router-dom'
import { planLine, usePlan } from '../api/billing'
import { useDocuments } from '../api/documents'
import { useMeetings } from '../api/meetings'
import { useMemory, usePeople } from '../api/people'
import { useTasks } from '../api/tasks'
import { useAuth } from '../auth/AuthContext'
import FeedbackMenu from '../components/FeedbackMenu'
import { ListGroup, ListRow } from '../components/ListGroup'
import { KindTile } from '../components/IconTile'
import { savedName } from '../lib/displayName'
import { hue, KINDS, type Kind } from '../lib/kinds'
import { isSavedLink } from '../lib/taskLink'

const count = (n: number | undefined, one: string, many: string, none: string) => (n === undefined ? ' ' : n === 0 ? none : `${n} ${n === 1 ? one : many}`)

// One thing that is yours, in a colour of its own, so each is found by its colour after a day or two.
function Mine({ to, kind, label, detail, wide = false }: { to: string; kind: Kind; label: string; detail: string; wide?: boolean }) {
  return (
    <Link
      to={to}
      className={`pressable flex rounded-2xl p-3.5 ${wide ? 'col-span-2 items-center gap-3.5' : 'flex-col gap-3'}`}
      style={{ background: `color-mix(in srgb, ${hue(KINDS[kind].color)} 13%, var(--sb-bg-card))` }}
    >
      <KindTile kind={kind} />
      <span className="min-w-0">
        <span className="block text-[0.9375rem] font-semibold">{label}</span>
        <span className="block truncate text-[0.8125rem] text-text-muted">{detail}</span>
      </span>
    </Link>
  )
}

// You: everything that is yours, then the apps it works with, then the app itself.
export default function YouPage() {
  const { user } = useAuth()
  const [feedback, setFeedback] = useState(false)
  const name = savedName(user)
  const { data: plan } = usePlan()
  const { data: people } = usePeople()
  const { data: meetings } = useMeetings()
  const { data: papers } = useDocuments()
  const { data: memory } = useMemory()
  const { data: taskData } = useTasks('all')
  const open = taskData?.tasks.filter((t) => t.status === 'open')
  return (
    <div>
      <header className="mb-4 flex items-center gap-3 pt-1">
        <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-accent text-[1.125rem] font-semibold text-accent-contrast" aria-hidden="true">
          {(name || user?.email || '?')[0].toUpperCase()}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{name || 'You'}</h1>
          <p className="truncate text-[0.875rem] text-text-muted">{user?.email}</p>
        </div>
      </header>
      <nav aria-label="Yours" className="mb-6 grid grid-cols-2 gap-2.5 lg:gap-3">
        <Mine to="/you/memory" kind="memory" label="My memory" detail={count(memory?.reduce((n, p) => n + p.facts.length, 0), 'thing remembered', 'things remembered', 'What is remembered, to change or forget')} wide />
        <Mine to="/people" kind="person" label="My people" detail={count(people?.people.length, 'person', 'people', 'Who you write about')} />
        <Mine to="/meetings" kind="meeting" label="My meetings" detail={count(meetings?.meetings.length, 'meeting', 'meetings', 'Record your first')} />
        <Mine to="/documents" kind="document" label="My documents" detail={count(papers?.documents.length, 'document', 'documents', 'IDs, papers, tickets')} />
        <Mine to="/calendar" kind="calendar" label="My calendar" detail="Your days in one place" />
        <Mine to="/today" kind="todo" label="My to-dos" detail={count(open?.filter((t) => !t.list_id).length, 'open', 'open', 'All done')} />
        <Mine to="/links" kind="link" label="My links" detail={count(open?.filter(isSavedLink).length, 'saved', 'saved', 'Videos and articles')} />
      </nav>
      <ListGroup title="Other apps">
        <ListRow icon={Bot} label="My context" detail="What Claude and ChatGPT know about you" to="/you/context" />
        <ListRow icon={Mails} label="Gmail, Slack and Drive" detail="Find something there and keep it here" to="/apps" />
      </ListGroup>
      <ListGroup title="The app">
        {plan && <ListRow icon={Gauge} label="My plan" detail={planLine(plan)} to="/you/plan" />}
        <ListRow icon={SettingsIcon} label="Settings" detail="Reminders, connections, look, app lock" to="/settings" />
        <ListRow icon={ShieldCheck} label="Privacy" detail="What is kept, and who reads it" to="/privacy" />
        <ListRow icon={CircleHelp} label="Help & FAQ" to="/help" />
        <ListRow icon={Smile} label="Send feedback" detail="Rate the app or report a problem" chevron onClick={() => setFeedback(true)} />
      </ListGroup>
      {feedback && <FeedbackMenu onClose={() => setFeedback(false)} />}
    </div>
  )
}
