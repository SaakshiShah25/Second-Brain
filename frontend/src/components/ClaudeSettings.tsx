import { useState } from 'react'
import { AtSign, BookUser, Bot, CalendarDays, Check, Copy, HardDrive, Mails, Plug, Unplug } from 'lucide-react'
import { api } from '../api/client'
import { choiceLine, useConnections, useEmailAddress, useGoogle, useGoogleOff, useStartGoogle } from '../api/connections'
import { isPhoneApp } from '../lib/phoneApp'
import ConfirmDialog from './ConfirmDialog'
import ConnectionSheet from './connections/ConnectionSheet'
import { ListGroup, ListRow } from './ListGroup'
import { toast } from './Toast'
import { sayError } from '../lib/plainWords'
import { MCP_URL } from '../lib/mcpUrl'

// Settings > Connected apps: Claude and ChatGPT (what each may see and what it did), Google Calendar and Drive, and the address to
// forward email to.

async function copyText(text: string, done: () => void) {
  try {
    await navigator.clipboard.writeText(text)
    done()
  } catch {
    toast(text) // can't copy here: show it to be copied by hand
  }
}

export default function ClaudeSettings() {
  const { data } = useConnections()
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const open = data?.connections.find((c) => c.id === openId)

  async function disconnectAll() {
    setBusy(true)
    try {
      await api.post('/mcp/oauth/disconnect')
      toast('Every app has been disconnected')
      setConfirming(false)
    } catch (e) {
      toast(sayError(e, "Couldn't disconnect. Please try again."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <ListGroup
        title="Claude and ChatGPT"
        footer="Add this address as a custom connector: in Claude under Settings, Connectors; in ChatGPT where your plan offers connectors. You are sent back here to choose which spaces it may see."
      >
        {data?.connections.map((c) => (
          <ListRow key={c.id} icon={Bot} iconColor="var(--sb-accent)" soft label={c.name} detail={c.paused ? 'Paused' : choiceLine(c, data.spaces)} chevron onClick={() => setOpenId(c.id)} />
        ))}
        <ListRow
          icon={Plug}
          iconColor="var(--sb-text-muted)"
          soft
          label="Connector address"
          detail={<span className="break-all">{MCP_URL}</span>}
          trailing={copied ? <Check size={18} strokeWidth={2.4} className="text-accent" /> : <Copy size={18} strokeWidth={2} className="text-text-muted" />}
          onClick={() => copyText(MCP_URL, () => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) })}
        />
        <ListRow icon={BookUser} iconColor="var(--sb-text-muted)" soft label="My context" detail="What they are told about you, and how to connect" to="/you/context" />
        <ListRow icon={Unplug} iconColor="var(--sb-danger)" soft danger label="Disconnect all" detail="Cuts off every connected app right away" chevron onClick={() => setConfirming(true)} />
      </ListGroup>
      <ListGroup title="Your other apps">
        <ListRow icon={Mails} iconColor="var(--sb-text-muted)" soft label="Gmail, Slack and Drive" detail="Search them here, and keep what matters" to="/apps" />
      </ListGroup>
      <GoogleAndEmail />
      {open && data && <ConnectionSheet connection={open} options={data} onClose={() => setOpenId(null)} />}
      {confirming && (
        <ConfirmDialog
          title="Disconnect every app?"
          message="Claude, ChatGPT and anything else you connected lose access straight away, on every device. You can connect them again later."
          confirmLabel="Disconnect all"
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={disconnectAll}
        />
      )}
    </>
  )
}

function GoogleAndEmail() {
  const { data } = useGoogle()
  const start = useStartGoogle()
  const off = useGoogleOff()
  const mail = useEmailAddress()
  const [asking, setAsking] = useState<'calendar' | 'drive' | 'email' | null>(null)
  if (!data || (!data.ready && !data.email_ready)) return null
  const address = data.email_address
  // Google refuses to sign anyone in inside another app's window.
  const connect = (feature: 'calendar' | 'drive') => (isPhoneApp() ? toast('Connect Google from the website, on any browser. It works here afterwards.') : start.mutate(feature))
  return (
    <>
      <ListGroup title="Google and email" footer="The calendar is only looked at, and nothing in it is saved. From Drive we can open only the files you pick, and they stay in Drive.">
        {data.ready && (
          <ListRow icon={CalendarDays} iconColor="var(--sb-text-muted)" soft label="Google Calendar" disabled={start.isPending}
            detail={data.calendar ? `On${data.email ? `, ${data.email}` : ''}. Its events show in Calendar and My today` : 'See its events in Calendar and My today'}
            chevron onClick={() => (data.calendar ? setAsking('calendar') : connect('calendar'))} />
        )}
        {data.ready && (
          <ListRow icon={HardDrive} iconColor="var(--sb-text-muted)" soft label="Pick files from Google Drive" disabled={start.isPending} detail="They show up in Documents and stay in Drive" chevron onClick={() => connect('drive')} />
        )}
        {data.drive && <ListRow icon={Unplug} iconColor="var(--sb-text-muted)" soft label="Disconnect Google Drive" chevron onClick={() => setAsking('drive')} />}
        {data.email_ready && (
          <ListRow icon={AtSign} iconColor="var(--sb-text-muted)" soft label="Forward bills and tickets" disabled={mail.isPending}
            detail={address ? <><span className="break-all">{address}</span><br />Forward from the email you sign in with. Attachments go to Documents, plain emails become notes.</> : 'Get a private address to forward emails to'}
            trailing={address ? <Copy size={18} strokeWidth={2} className="text-text-muted" /> : undefined}
            onClick={() => (address ? copyText(address, () => toast('Address copied')) : mail.mutate('get'))} />
        )}
        {data.email_ready && address && <ListRow label={<span className="text-[0.9375rem] text-text-muted">Change or turn off this address</span>} chevron onClick={() => setAsking('email')} />}
      </ListGroup>
      {(asking === 'calendar' || asking === 'drive') && (
        <ConfirmDialog
          title={asking === 'calendar' ? 'Disconnect Google Calendar?' : 'Disconnect Google Drive?'}
          message={asking === 'calendar' ? 'Its events stop showing here. Nothing in your calendar changes.' : 'The files you picked stay listed in Documents, but can’t be opened from here until you connect again. Nothing in your Drive changes.'}
          confirmLabel="Disconnect"
          busy={off.isPending}
          onCancel={() => setAsking(null)}
          onConfirm={() => off.mutate(asking, { onSettled: () => setAsking(null) })}
        />
      )}
      {asking === 'email' && (
        <ConfirmDialog
          title="Stop this address?"
          message="Emails sent to it are dropped from now on. What was filed stays. You can get a new address any time."
          confirmLabel="Stop it"
          busy={mail.isPending}
          onCancel={() => setAsking(null)}
          onConfirm={() => mail.mutate('off', { onSettled: () => setAsking(null) })}
        />
      )}
    </>
  )
}
