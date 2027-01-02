import { useRef, useState } from 'react'
import { friendlyDate, isoLocal } from '../../lib/dates'
import { shareOrDownload } from '../../lib/shareFile'
import { lockBackup, openBackup } from '../../lib/phoneBackup'
import { rememberBackup, restorePhoneSpaces, usePhoneSpaces } from '../../lib/phoneSpaces'
import Button from '../Button'
import Sheet from '../Sheet'
import { Label, PasswordInput } from '../fields'
import { sayError } from '../../lib/plainWords'

const SHORTEST = 8

// The spaces on this phone as one locked file, and back again.
export default function BackupSheet({ onClose }: { onClose: () => void }) {
  const { spaces, backedUp } = usePhoneSpaces()
  const chooser = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null) // a backup to put back
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  async function run(work: () => Promise<string>) {
    setBusy(true)
    setError('')
    try {
      setDone(await work())
      setPassword('')
      setAgain('')
    } catch (e) {
      setError(sayError(e, 'That didn’t work.'))
    } finally {
      setBusy(false)
    }
  }
  const make = () =>
    run(async () => {
      const locked = await lockBackup(spaces, password)
      const kept = await shareOrDownload(new File([locked], `myconfia-phone-spaces-${isoLocal(new Date())}.json`, { type: 'application/json' }))
      if (!kept) return ''
      await rememberBackup()
      return 'The backup file was made. Keep it somewhere other than this phone, and remember its password.'
    })
  const putBack = () =>
    run(async () => {
      const found = await openBackup(await file!.text(), password)
      await restorePhoneSpaces(found)
      setFile(null)
      return `${found.length} ${found.length === 1 ? 'space is' : 'spaces are'} back on this phone.`
    })

  return (
    <Sheet onClose={busy ? undefined : onClose} title={file ? 'Put a backup back' : 'Backup of the spaces on this phone'}>
      <input ref={chooser} type="file" accept=".json,application/json" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setDone(''); setError(''); setPassword(''); setAgain(''); e.target.value = '' }} />
      {done ? (
        <>
          <p className="mb-5 text-[0.9375rem] leading-relaxed">{done}</p>
          <Button size="lg" block variant="primary" onClick={onClose}>Done</Button>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void (file ? putBack() : make()) }} className="flex flex-col gap-3.5">
          <p className="text-[0.9375rem] leading-relaxed text-text-muted">
            {file
              ? 'Nothing on this phone is removed. Of something that is in both, the newer one stays.'
              : `One file with everything in them, locked with a password you choose. ${backedUp ? `Last made ${friendlyDate(isoLocal(new Date(backedUp))).toLowerCase()}. What you add later isn’t in it.` : 'You haven’t made one yet.'}`}
          </p>
          {(file || spaces.length > 0) && (
            <>
              <div>
                <Label>{file ? `Password of ${file.name}` : 'Password for this file'}</Label>
                <PasswordInput value={password} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />
              </div>
              {!file && (
                <div>
                  <Label>The same again</Label>
                  <PasswordInput value={again} autoComplete="off" onChange={(e) => setAgain(e.target.value)} />
                  <p className="mt-1.5 text-[0.8125rem] text-text-muted">At least {SHORTEST} characters. Without it nobody can open the file, not even us.</p>
                </div>
              )}
              {error && <p role="alert" className="text-[0.875rem] text-danger">{error}</p>}
              <Button type="submit" size="lg" block variant="primary" disabled={busy || (file ? !password : password.length < SHORTEST || password !== again)}>
                {busy ? 'One moment…' : file ? 'Put it back' : 'Make the backup file'}
              </Button>
            </>
          )}
          {!file && <Button type="button" size="lg" block onClick={() => chooser.current?.click()} disabled={busy}>I have a backup file</Button>}
        </form>
      )}
    </Sheet>
  )
}
