import { AudioLines, Brain, Gauge, CircleHelp, FolderLock, Settings as SettingsIcon, ShieldCheck, UsersRound } from 'lucide-react'
import { planLine, usePlan } from '../api/billing'
import { useAuth } from '../auth/AuthContext'
import { ListGroup, ListRow } from '../components/ListGroup'
import PageHeader from '../components/PageHeader'
import { savedName } from '../lib/displayName'

const MUTED = 'var(--sb-text-muted)'

// You: what is remembered, who is in it, and how the app is set up.
export default function YouPage() {
  const { user } = useAuth()
  const name = savedName(user)
  const { data: plan } = usePlan()
  return (
    <div>
      <PageHeader title={name || 'You'} subtitle={user?.email} />
      <ListGroup title="Your memory">
        <ListRow icon={Brain} label="What I remember" detail="Everything known about you and your people. Change or forget any of it" to="/you/memory" />
        <ListRow icon={UsersRound} label="People" detail="Who your notes and to-dos are about" to="/people" />
        <ListRow icon={AudioLines} label="Meetings" detail="Record one, and get a page of what was said and promised" to="/meetings" />
        <ListRow icon={FolderLock} label="Documents" detail="IDs, insurance and papers, locked and easy to pull up" to="/documents" />
      </ListGroup>
      <ListGroup title="The app">
        {plan?.on && <ListRow icon={Gauge} label="Plan" detail={planLine(plan)} to="/you/plan" />}
        <ListRow icon={SettingsIcon} iconColor={MUTED} soft label="Settings" detail="Reminders, connections, look, app lock" to="/settings" />
        <ListRow icon={ShieldCheck} iconColor={MUTED} soft label="Privacy" detail="What is kept, and who reads it" to="/privacy" />
        <ListRow icon={CircleHelp} iconColor={MUTED} soft label="Help & FAQ" to="/help" />
      </ListGroup>
    </div>
  )
}
