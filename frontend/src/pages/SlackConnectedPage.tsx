import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { finishSlack } from '../api/apps'
import PageHeader from '../components/PageHeader'
import { toast } from '../components/Toast'
import { sayError } from '../lib/plainWords'

// Where Slack sends the person back. The code it gives is only good together with their own sign-in here.
export default function SlackConnectedPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const started = useRef(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (started.current) return
    started.current = true
    const code = params.get('code')
    const state = params.get('state')
    if (!code || !state) {
      setError(params.get('error') === 'access_denied' ? 'You said no at Slack, so nothing was connected.' : 'Slack didn’t finish that. Nothing was connected.')
      return
    }
    finishSlack({ code, state })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['apps'] })
        toast('Slack is connected')
        navigate('/apps?in=slack', { replace: true })
      })
      .catch((e) => setError(sayError(e, 'That didn’t work. Please try again.')))
  }, [params, navigate, queryClient])
  return (
    <div>
      <PageHeader title="Slack" backTo="/apps" />
      <p className="text-[0.9375rem] text-text-muted">{error || 'Finishing…'}</p>
      {error && <Link to="/apps" className="pressable mt-3 inline-block text-[0.9375rem] font-medium text-accent">Back</Link>}
    </div>
  )
}
