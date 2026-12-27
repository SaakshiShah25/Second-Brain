import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Users } from 'lucide-react'
import { lookAtInvite, useJoin, type Invitation } from '../api/sharing'
import { useAuth } from '../auth/AuthContext'
import Button from '../components/Button'
import { forgetInvite } from '../lib/pendingInvite'

// Where an invite link lands. The secret is after the "#", so it never reaches a server's logs.
export default function JoinPage() {
  const token = useLocation().hash.slice(1)
  const navigate = useNavigate()
  const { user } = useAuth()
  const join = useJoin()
  const [about, setAbout] = useState<Invitation | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    forgetInvite()
    if (!token) return setError('This link is not complete. Ask for it again.')
    lookAtInvite(token).then(setAbout, (e) => setError(e?.status === 404 ? 'This link has been used, cancelled, or is more than a week old. Ask for a new one.' : e instanceof Error ? e.message : 'That didn’t work. Try again.'))
  }, [token])

  const box = 'mx-auto mt-10 w-full max-w-md rounded-3xl border border-border bg-bg-card p-6 shadow-card'
  if (error)
    return (
      <div className={box}>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Can’t open this invite</h1>
        <p className="mt-2 mb-5 text-[0.9375rem] leading-relaxed text-text-muted">{error}</p>
        <Button size="lg" block onClick={() => navigate('/', { replace: true })}>Go to Home</Button>
      </div>
    )
  if (!about) return <p className="py-10 text-center text-[0.9375rem] text-text-muted">Loading…</p>
  const already = about.yours || about.inside
  return (
    <div className={box}>
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent"><Users size={24} strokeWidth={2} /></span>
      <h1 className="font-display text-2xl font-semibold tracking-tight">{about.yours ? `“${about.space}” is your own space` : about.inside ? `You’re already in “${about.space}”` : `Join “${about.space}”?`}</h1>
      {!already && (
        <>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-text-muted">
            {about.owner} is sharing this space with you. You can {about.role === 'edit' ? 'read it, ask it questions, and add and change things.' : 'read it and ask it questions.'}
          </p>
          <ul className="mt-4 flex flex-col gap-2 text-[0.875rem] leading-relaxed text-text-muted">
            <li>{about.owner} will see your name and email ({user?.email}). Others in it see your name.</li>
            <li>What you add there belongs to the space and stays if you leave.</li>
            <li>Nobody there sees anything else in your MyConfía.</li>
          </ul>
        </>
      )}
      <Button
        variant="primary"
        size="lg"
        block
        className="mt-6"
        disabled={join.isPending}
        onClick={() =>
          about.yours
            ? navigate('/notes', { replace: true })
            : join.mutate(token, { onSuccess: ({ space_id }) => navigate(`/shared/${space_id}`, { replace: true }), onError: (e) => setError(e instanceof Error ? e.message : 'That didn’t work.') })
        }
      >
        {join.isPending ? 'Joining…' : already ? 'Open it' : 'Join'}
      </Button>
      {!already && <Button variant="ghost" size="lg" block className="mt-2" onClick={() => navigate('/', { replace: true })}>Not now</Button>}
    </div>
  )
}
