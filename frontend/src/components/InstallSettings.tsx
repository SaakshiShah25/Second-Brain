import { useState } from 'react'
import { Download } from 'lucide-react'
import { platform, useInstall } from '../lib/install'
import { ListRow } from './ListGroup'

const STEPS: Record<ReturnType<typeof platform>, string> = {
  ios: 'In Safari, tap the Share button, then “Add to Home Screen”. (Chrome on iPhone cannot install apps - open this page in Safari.)',
  android: 'In Chrome, tap the ⋮ menu at the top right, then “Install app” (or “Add to Home screen”). If neither shows, reload the page once and look again.',
  desktop: 'In Chrome, click the install icon at the right end of the address bar, or ⋮ → “Cast, save and share” → “Install page as app”.',
}

// You > Help & FAQ: install as an app. One tap when Chrome has offered the install prompt; otherwise the exact steps for this browser.
export default function InstallSettings() {
  const { installed, canPrompt, install } = useInstall()
  const [showSteps, setShowSteps] = useState(false)
  if (installed) return null
  return (
    <ListRow
      icon={Download}
      label="Install the app"
      detail={showSteps ? STEPS[platform()] : undefined}
      chevron={!showSteps}
      onClick={async () => {
        if (!canPrompt || (await install()) === 'unavailable') setShowSteps((v) => !v)
      }}
    />
  )
}
