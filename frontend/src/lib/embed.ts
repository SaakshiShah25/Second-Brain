// What can be played inside the app, and the address of its player. Nothing is loaded from these places until someone presses play.
const ID = /^[\w-]{11}$/

export interface Player {
  src: string
  shape: 'video' | 'tall' | 'audio'
}

function seconds(value: string | null): number {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value ?? '')
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0
}

export function playerFor(address: string): Player | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.replace(/^(?:www|m|music)\./, '')
  const parts = url.pathname.split('/').filter(Boolean)
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = host === 'youtu.be' ? parts[0] : ['shorts', 'live', 'embed'].includes(parts[0]) ? parts[1] : url.searchParams.get('v')
    if (!id || !ID.test(id)) return null
    const from = seconds(url.searchParams.get('t') ?? url.searchParams.get('start'))
    return { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0${from ? `&start=${from}` : ''}`, shape: parts[0] === 'shorts' ? 'tall' : 'video' }
  }
  if (host === 'vimeo.com' && /^\d+$/.test(parts[0] ?? '')) return { src: `https://player.vimeo.com/video/${parts[0]}?autoplay=1&dnt=1`, shape: 'video' }
  if (host === 'open.spotify.com') {
    const [kind, id] = parts[0]?.startsWith('intl-') ? parts.slice(1) : parts
    if (['track', 'album', 'playlist', 'episode', 'show'].includes(kind) && /^\w+$/.test(id ?? '')) return { src: `https://open.spotify.com/embed/${kind}/${id}`, shape: 'audio' }
  }
  return null
}
