import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { api } from '../api/client'
import { choiceLine, useConnections, useEmailAddress, useGoogle, useGoogleOff, useStartGoogle } from '../api/connections'
import { isPhoneApp } from '../lib/phoneApp'
import { Link } from 'react-router-dom'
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
        footer={<>Add the address in Claude or ChatGPT as a custom connector, then choose which spaces it can see. <Link to="/you/context" className="text-link">How to connect</Link></>}
      >
        {data?.connections.map((c) => (
          <ListRow key={c.id} label={c.name} detail={c.paused ? 'Paused' : choiceLine(c, data.spaces)} chevron onClick={() => setOpenId(c.id)} />
        ))}
        <ListRow
          label="Address to add"
          detail={<span className="break-all">{MCP_URL}</span>}
          trailing={copied ? <Check size={18} strokeWidth={2.4} className="text-accent" /> : <Copy size={18} strokeWidth={2} className="text-text-muted" />}
          onClick={() => copyText(MCP_URL, () => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) })}
        />
        {!!data?.connections.length && <ListRow danger label="Disconnect all" onClick={() => setConfirming(true)} />}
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
      <ListGroup title="Google and email" footer="Your calendar is only read, never saved. From Drive we open only the files you pick.">
        {data.ready && (
          <ListRow label="Google Calendar" disabled={start.isPending}
            detail={data.calendar && data.email ? data.email : undefined} value={data.calendar ? 'On' : 'Connect'}
            chevron onClick={() => (data.calendar ? setAsking('calendar') : connect('calendar'))} />
        )}
        {data.ready && (
          <ListRow label="Pick files from Google Drive" disabled={start.isPending} chevron onClick={() => connect('drive')} />
        )}
        {data.drive && <ListRow label="Disconnect Google Drive" chevron onClick={() => setAsking('drive')} />}
        {data.email_ready && (
          <ListRow label="Forward bills and tickets" disabled={mail.isPending}
            detail={address ? <><span className="break-all">{address}</span><br />Forward from the email you sign in with. Attachments go to Documents, plain emails become notes.</> : undefined}
            value={address ? undefined : 'Get an address'}
            trailing={address ? <Copy size={18} strokeWidth={2} className="text-text-muted" /> : undefined}
            onClick={() => (address ? copyText(address, () => toast('Address copied')) : mail.mutate('get'))} />
        )}
        {data.email_ready && address && <ListRow label="Change or turn off this address" chevron onClick={() => setAsking('email')} />}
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
