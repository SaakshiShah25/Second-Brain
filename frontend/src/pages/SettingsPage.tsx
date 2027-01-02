import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Activity, Bell, Blocks, Check, ChevronRight, Download, EyeOff, LockKeyhole, LogOut, SunMoon, UserRound, type LucideIcon } from 'lucide-react'
import { useIsAdmin } from '../api/admin'
import { fetchBlob } from '../api/client'
import { useDeleteAccount, useSettings, useUpdateSettings } from '../api/settings'
import type { FontSize, Theme } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import AppLockSettings from '../components/AppLockSettings'
import ClaudeSettings from '../components/ClaudeSettings'
import ConfirmDialog from '../components/ConfirmDialog'
import EmailSettings from '../components/EmailSettings'
import IconTile from '../components/IconTile'
import { ListGroup, ListRow } from '../components/ListGroup'
import NameSheet from '../components/NameSheet'
import PageHeader from '../components/PageHeader'
import PushSettings from '../components/PushSettings'
import Segmented from '../components/Segmented'
import { toast } from '../components/Toast'
import { savedName } from '../lib/displayName'
import { choosePalette, currentPalette, paletteColors, PALETTES } from '../lib/palette'
import { usePhoneSpaces } from '../lib/phoneSpaces'
import { useIsDesktop } from '../lib/useIsDesktop'

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]
const SIZES: { value: FontSize; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' },
]

type SectionId = 'account' | 'appearance' | 'notifications' | 'security' | 'connections'
const SECTIONS: { id: SectionId; label: string; icon: LucideIcon }[] = [
  { id: 'account', label: 'Account', icon: UserRound },
  { id: 'appearance', label: 'Appearance', icon: SunMoon },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'security', label: 'App lock and data', icon: LockKeyhole },
  { id: 'connections', label: 'Connected apps', icon: Blocks },
]

// A phone: a short menu, and a page for each part. A laptop: the menu on the left and the part beside it. Help, privacy and the plan are on
// the You page, not here.
export default function SettingsPage() {
  const { section } = useParams()
  const desktop = useIsDesktop()
  const chosen = SECTIONS.find((s) => s.id === section)
  const current = chosen ?? (desktop ? SECTIONS[0] : null)
  if (!current) {
    return (
      <div>
        <PageHeader backTo="/you" title="Settings" />
        <Menu />
      </div>
    )
  }
  if (!desktop) {
    return (
      <div>
        <PageHeader backTo="/settings" backLabel="Settings" title={current.label} />
        <Section id={current.id} />
      </div>
    )
  }
  return (
    <div>
      <PageHeader title="Settings" />
      <div className="grid grid-cols-[13rem_minmax(0,36rem)] items-start gap-10">
        <SideMenu current={current.id} />
        <div>
          <h2 className="mb-4 text-[1.125rem] font-semibold tracking-tight">{current.label}</h2>
          <Section id={current.id} />
        </div>
      </div>
    </div>
  )
}

function Menu() {
  const { user, signOut } = useAuth()
  const { data: settings } = useSettings()
  const isAdmin = useIsAdmin().data?.admin
  const name = savedName(user)
  const theme = THEMES.find((t) => t.value === settings?.theme)?.label
  return (
    <>
      <Link to="/settings/account" className="pressable mb-6 flex items-center gap-3.5 rounded-2xl border border-border bg-bg-card px-4 py-3.5">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-accent text-[1.125rem] font-semibold text-accent-contrast">{(name[0] ?? user?.email?.[0] ?? '?').toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-semibold">{name || user?.email}</span>
          <span className="block truncate text-[0.8125rem] text-text-muted">{name ? user?.email : 'Account'}</span>
        </span>
        <ChevronRight size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
      </Link>
      <ListGroup>
        {SECTIONS.slice(1).map((s) => (
          <ListRow key={s.id} icon={s.icon} label={s.label} value={s.id === 'appearance' ? theme : undefined} to={`/settings/${s.id}`} />
        ))}
        {isAdmin && <ListRow icon={Activity} label="Admin" to="/admin" />}
      </ListGroup>
      <ListGroup>
        <ListRow icon={LogOut} label="Sign out" onClick={() => signOut()} />
      </ListGroup>
    </>
  )
}

function SideMenu({ current }: { current: SectionId }) {
  const isAdmin = useIsAdmin().data?.admin
  const cls = (on: boolean) => `pressable flex h-10 items-center gap-2.5 rounded-lg px-3 text-[0.9375rem] ${on ? 'bg-bg-elevated font-medium text-text' : 'text-text-muted hover:bg-bg-hover'}`
  return (
    <nav aria-label="Settings" className="sticky top-4 flex flex-col gap-0.5">
      {SECTIONS.map(({ id, label, icon: Icon }) => (
        <Link key={id} to={`/settings/${id}`} replace aria-current={id === current ? 'page' : undefined} className={cls(id === current)}>
          <IconTile icon={Icon} size="xs" quiet />
          {label}
        </Link>
      ))}
      {isAdmin && (
        <Link to="/admin" className={cls(false)}>
          <IconTile icon={Activity} size="xs" quiet />
          Admin
        </Link>
      )}
    </nav>
  )
}

function Section({ id }: { id: SectionId }) {
  switch (id) {
    case 'account':
      return <Account />
    case 'appearance':
      return <Appearance />
    case 'notifications':
      return <Notifications />
    case 'security':
      return <Security />
    case 'connections':
      return <ClaudeSettings />
  }
}

// Two ways to be told, each with its own switches: on this device, and by email.
function Notifications() {
  return (
    <>
      <PushSettings />
      <EmailSettings />
    </>
  )
}

function Account() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const phoneOnly = usePhoneSpaces().spaces.length
  const deleteAccount = useDeleteAccount()
  const [confirming, setConfirming] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const name = savedName(user)
  return (
    <>
      <ListGroup>
        <ListRow label="Name" value={name || 'Add'} chevron onClick={() => setEditingName(true)} />
        <ListRow label="Email" value={user?.email} />
      </ListGroup>
      <ListGroup>
        <ListRow label="Sign out" onClick={() => signOut()} />
        <ListRow danger label={deleteAccount.isPending ? 'Deleting…' : 'Delete account'} disabled={deleteAccount.isPending} onClick={() => setConfirming(true)} />
      </ListGroup>
      {deleteAccount.isError && <p className="-mt-4 mb-6 px-4 text-sm text-danger">Something went wrong. Please try again.</p>}
      {editingName && <NameSheet initial={name} onClose={() => setEditingName(false)} />}
      {confirming && (
        <ConfirmDialog
          title="Delete your account?"
          message={`This permanently deletes your account and everything in it: every note and task${phoneOnly ? `, and the ${phoneOnly === 1 ? 'space' : `${phoneOnly} spaces`} kept only on this phone` : ''}. There's no way to undo this or recover the data afterward.`}
          confirmLabel="Delete permanently"
          busy={deleteAccount.isPending}
          busyLabel="Deleting…"
          onConfirm={() => {
            deleteAccount.mutate(undefined, {
              onSuccess: async () => {
                await signOut(true)
                navigate('/login', { replace: true })
              },
              onError: () => setConfirming(false),
            })
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  )
}

function Appearance() {
  const { data: settings } = useSettings()
  const update = useUpdateSettings()
  const [palette, setPalette] = useState(currentPalette)
  const theme = settings?.theme ?? 'light'
  return (
    <ListGroup>
      <Choice label="Theme" value={settings?.theme ?? 'light'} options={THEMES} onChange={(theme) => update.mutate({ theme })} />
      <div className="flex min-h-[3.25rem] items-center justify-between gap-3 px-4 py-2.5">
        <span className="text-[0.9375rem]">Colours</span>
        <div className="flex gap-1" role="group" aria-label="Colours">
          {PALETTES.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-label={p.name}
              title={p.name}
              aria-pressed={palette === p.id}
              onClick={() => {
                choosePalette(p.id, theme)
                setPalette(p.id)
              }}
              className="pressable flex h-11 w-11 items-center justify-center"
            >
              <span className={`flex h-8 w-8 items-center justify-center rounded-full text-bg-card ${palette === p.id ? 'ring-2 ring-text ring-offset-2 ring-offset-bg-card' : ''}`} style={{ background: paletteColors(p.id, theme).accent }}>
                {palette === p.id && <Check size={16} strokeWidth={2.6} />}
              </span>
            </button>
          ))}
        </div>
      </div>
      <Choice label="Text size" value={settings?.font_size ?? 'default'} options={SIZES} onChange={(font_size) => update.mutate({ font_size })} />
    </ListGroup>
  )
}

function Choice<T extends string>({ label, ...rest }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-[0.9375rem]">{label}</span>
      <Segmented {...rest} className="sm:w-64" />
    </div>
  )
}

function Security() {
  const [exporting, setExporting] = useState(false)
  async function downloadData() {
    setExporting(true)
    try {
      const blob = await fetchBlob('/api/settings/export')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `myconfia-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast("Couldn't prepare your data. Please try again.")
    } finally {
      setExporting(false)
    }
  }
  return (
    <ListGroup>
      <AppLockSettings />
      <ListRow icon={EyeOff} label="Names hidden from AI" to="/you/names" />
      <ListRow icon={Download} label={exporting ? 'Preparing…' : 'Download my data'} disabled={exporting} chevron onClick={downloadData} />
    </ListGroup>
  )
}
