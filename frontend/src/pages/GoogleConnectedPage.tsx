import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { finishGoogle } from '../api/connections'
import PageHeader from '../components/PageHeader'
import { toast } from '../components/Toast'
import { sayError } from '../lib/plainWords'

// Where Google sends the person back after they said yes (or no). The code it gives is only good together with their own sign-in here.
export default function GoogleConnectedPage() {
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
      setError(params.get('error') === 'access_denied' ? 'You said no at Google, so nothing was connected.' : 'Google didn’t finish that. Nothing was connected.')
      return
    }
    finishGoogle({ code, state, picked: params.get('picked_file_ids') ?? '' })
      .then(({ feature, added }) => {
        void queryClient.invalidateQueries()
        if (feature === 'gmail' || feature === 'drive_search') {
          toast(feature === 'gmail' ? 'Gmail is connected' : 'Drive is connected')
          navigate(`/apps?in=${feature === 'gmail' ? 'gmail' : 'drive'}`, { replace: true })
          return
        }
        toast(feature === 'calendar' ? 'Your calendar is connected' : added === 0 ? 'No new files were added' : `${added} file${added === 1 ? '' : 's'} added from Drive`)
        navigate(feature === 'calendar' ? '/calendar' : '/documents', { replace: true })
      })
      .catch((e) => setError(sayError(e, 'That didn’t work. Please try again.')))
  }, [params, navigate, queryClient])

  return (
    <div>
      <PageHeader title="Google" backTo="/settings" />
      <p className="text-[0.9375rem] text-text-muted">{error || 'Finishing…'}</p>
      {error && <Link to="/settings" className="pressable mt-3 inline-block text-[0.9375rem] font-medium text-accent">Back to Settings</Link>}
    </div>
  )
}
