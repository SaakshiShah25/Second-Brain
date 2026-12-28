import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useSaveLink } from '../api/documents'
import Button from '../components/Button'
import UploadSheet from '../components/documents/UploadSheet'
import LinkCard from '../components/LinkCard'
import PageHeader from '../components/PageHeader'

interface Shared {
  title: string
  text: string
  url: string
  files: File[]
}

// What another app shared, left for us by the service worker (public/push-sw.js). Read once, then gone from the phone.
async function takeShared(): Promise<Shared | null> {
  if (!('caches' in window)) return null
  const cache = await caches.open('shared-with-me')
  const about = await cache.match('/shared/about')
  if (!about) return null
  const { title, text, url, files } = (await about.json()) as { title: string; text: string; url: string; files: { name: string; type: string }[] }
  const out: File[] = []
  for (let i = 0; i < files.length; i++) {
    const kept = await cache.match(`/shared/file-${i}`)
    if (kept) out.push(new File([await kept.blob()], files[i].name, { type: files[i].type }))
  }
  await caches.delete('shared-with-me')
  return { title, text, url, files: out }
}

// "Share to MyConfía" from another app (Android, once the app is installed): a link is saved at once, files go to Documents,
// plain words go to the chat box.
export default function SharePage() {
  const navigate = useNavigate()
  const save = useSaveLink()
  const started = useRef(false)
  const [shared, setShared] = useState<Shared | null | undefined>(undefined)
  const words = shared ? [shared.text, shared.text.includes(shared.url) ? '' : shared.url].filter(Boolean).join(' ').trim() : ''
  const { mutate } = save

  useEffect(() => {
    if (started.current) return
    started.current = true
    takeShared()
      .catch(() => null)
      .then((got) => {
        setShared(got)
        const all = got ? [got.text, got.text.includes(got.url) ? '' : got.url].filter(Boolean).join(' ') : ''
        if (got && !got.files.length && /https?:\/\//i.test(all)) mutate({ text: all.slice(0, 3000), title: got.title.slice(0, 400) })
      })
  }, [mutate])

  if (shared?.files.length) return <UploadSheet files={shared.files} onClose={() => navigate('/documents', { replace: true })} />
  const isLink = /https?:\/\//i.test(words)
  return (
    <div>
      <PageHeader title="Shared with MyConfía" backTo="/" />
      {(shared === undefined || save.isPending) && <p className="text-[0.9375rem] text-text-muted">Saving…</p>}
      {shared === null && (
        <p className="text-[0.9375rem] leading-relaxed text-text-muted">
          Nothing was shared. In another app, tap Share and choose MyConfía. <Link to="/" className="font-medium text-accent">Go to Home</Link>
        </p>
      )}
      {save.data && (
        <>
          <p className="text-[0.9375rem]">
            {save.data.known ? 'Already on' : 'Saved to'} <strong>{save.data.link.list ?? 'your links'}</strong>.
          </p>
          <LinkCard link={save.data.link} askWhy />
          <Button className="mt-4" onClick={() => navigate('/', { replace: true })}>Done</Button>
        </>
      )}
      {shared && !save.data && !save.isPending && (!isLink || save.isError) && (
        <>
          {save.isError && <p role="alert" className="mb-3 text-[0.9375rem] text-danger">That link couldn’t be saved just now.</p>}
          <p className="mb-4 rounded-2xl border border-border bg-bg-card p-4 text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{words || shared.title}</p>
          <Button variant="primary" onClick={() => navigate('/', { replace: true, state: { draft: words || shared.title } })}>Put it in the chat box</Button>
        </>
      )}
    </div>
  )
}
