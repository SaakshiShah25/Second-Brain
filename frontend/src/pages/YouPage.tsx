import { AudioLines, Bot, Brain, CalendarDays, CircleHelp, FolderLock, Gauge, Link2, ListTodo, Mails, Settings as SettingsIcon, ShieldCheck, UsersRound, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { planLine, usePlan } from '../api/billing'
import { useDocuments } from '../api/documents'
import { useMeetings } from '../api/meetings'
import { useMemory, usePeople } from '../api/people'
import { useTasks } from '../api/tasks'
import { useAuth } from '../auth/AuthContext'
import { ListGroup, ListRow } from '../components/ListGroup'
import { savedName } from '../lib/displayName'

const MUTED = 'var(--sb-text-muted)'
const count = (n: number | undefined, one: string, many: string, none: string) => (n === undefined ? ' ' : n === 0 ? none : `${n} ${n === 1 ? one : many}`)

// One thing that is yours, in a colour of its own, so each is found by its colour after a day or two.
function Mine({ to, icon: Icon, color, label, detail, wide = false }: { to: string; icon: LucideIcon; color: string; label: string; detail: string; wide?: boolean }) {
  const c = `var(--sb-fun-${color})`
  return (
    <Link
      to={to}
      className={`pressable flex rounded-2xl p-3.5 ${wide ? 'col-span-2 items-center gap-3.5' : 'flex-col gap-3'}`}
      style={{ background: `color-mix(in srgb, ${c} 13%, var(--sb-bg-card))` }}
    >
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-white" style={{ background: c, color: 'var(--sb-bg-card)' }}>
        <Icon size={20} strokeWidth={2.1} />
      </span>
      <span className="min-w-0">
        <span className="block text-[1rem] font-semibold">{label}</span>
        <span className="block truncate text-[0.8125rem] text-text-muted">{detail}</span>
      </span>
    </Link>
  )
}

// You: everything that is yours, then the apps it works with, then the app itself.
export default function YouPage() {
  const { user } = useAuth()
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
        <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-accent text-[1.25rem] font-semibold text-accent-contrast" aria-hidden="true">
          {(name || user?.email || '?')[0].toUpperCase()}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{name || 'You'}</h1>
          <p className="truncate text-[0.875rem] text-text-muted">{user?.email}</p>
        </div>
      </header>
      <nav aria-label="Yours" className="mb-6 grid grid-cols-2 gap-2.5 lg:gap-3">
        <Mine to="/you/memory" icon={Brain} color="orange" label="My memory" detail={count(memory?.reduce((n, p) => n + p.facts.length, 0), 'thing remembered', 'things remembered', 'What is remembered, to change or forget')} wide />
        <Mine to="/people" icon={UsersRound} color="pink" label="My people" detail={count(people?.people.length, 'person', 'people', 'Who you write about')} />
        <Mine to="/meetings" icon={AudioLines} color="sky" label="My meetings" detail={count(meetings?.meetings.length, 'meeting', 'meetings', 'Record your first')} />
        <Mine to="/documents" icon={FolderLock} color="sun" label="My documents" detail={count(papers?.documents.length, 'document', 'documents', 'IDs, papers, tickets')} />
        <Mine to="/calendar" icon={CalendarDays} color="teal" label="My calendar" detail="Your days in one place" />
        <Mine to="/today" icon={ListTodo} color="red" label="My to-dos" detail={count(open?.filter((t) => !t.list_id).length, 'open', 'open', 'All done')} />
        <Mine to="/links" icon={Link2} color="blue" label="My links" detail={count(open?.filter((t) => t.link).length, 'saved', 'saved', 'Videos and articles')} />
      </nav>
      <ListGroup title="Other apps">
        <ListRow icon={Bot} iconColor={MUTED} soft label="My context" detail="What Claude and ChatGPT know about you" to="/you/context" />
        <ListRow icon={Mails} iconColor={MUTED} soft label="Gmail, Slack and Drive" detail="Find something there and keep it here" to="/apps" />
      </ListGroup>
      <ListGroup title="The app">
        {plan && <ListRow icon={Gauge} iconColor={MUTED} soft label="My plan" detail={planLine(plan)} to="/you/plan" />}
        <ListRow icon={SettingsIcon} iconColor={MUTED} soft label="Settings" detail="Reminders, connections, look, app lock" to="/settings" />
        <ListRow icon={ShieldCheck} iconColor={MUTED} soft label="Privacy" detail="What is kept, and who reads it" to="/privacy" />
        <ListRow icon={CircleHelp} iconColor={MUTED} soft label="Help & FAQ" to="/help" />
      </ListGroup>
    </div>
  )
}
