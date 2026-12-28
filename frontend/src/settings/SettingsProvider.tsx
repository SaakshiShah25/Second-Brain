import { useLayoutEffect, useEffect, type ReactNode } from 'react'
import { useEmailChoice, useSettings } from '../api/settings'
import type { FontSize, Theme } from '../api/types'
import { isOffline } from '../lib/connection'
import { deviceTimeZone } from '../lib/push'

const THEME_KEY = 'sb-theme'
const FONT_SIZE_KEY = 'sb-font-size'

// Must match --sb-bg in styles/index.css for each theme.
const THEME_BAR_COLOR: Record<Theme, string> = { light: '#fdfbf7', dark: '#141210' }

function applyToDocument(theme: Theme, fontSize: FontSize) {
  document.documentElement.dataset.theme = theme
  document.documentElement.dataset.fontSize = fontSize
  // The status bar / Android task-switcher color should follow the theme
  // picked in-app, not just the OS-level scheme index.html's media-query
  // metas key off - otherwise a dark-mode user on a light-mode phone gets
  // a paper-colored bar over a graphite app.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    meta.content = THEME_BAR_COLOR[theme]
  })
}

// Applies the theme/font-size preference to <html> (see index.css's
// data-theme / data-font-size rules). Two layers, so a stored preference
// shows up instantly on load instead of flashing the dark default first:
//   1. useLayoutEffect applies last-known values from localStorage
//      synchronously, before the browser paints the first frame.
//   2. Once useSettings() resolves the real server value (the source of
//      truth - see api/routers/settings.py), it's re-applied and cached,
//      so a change made on another device shows up here too.
export default function SettingsProvider({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const cachedTheme = (localStorage.getItem(THEME_KEY) as Theme | null) || 'dark'
    const cachedFontSize = (localStorage.getItem(FONT_SIZE_KEY) as FontSize | null) || 'default'
    applyToDocument(cachedTheme, cachedFontSize)
  }, [])

  const { data: settings } = useSettings()

  useEffect(() => {
    if (!settings) return
    applyToDocument(settings.theme, settings.font_size)
    localStorage.setItem(THEME_KEY, settings.theme)
    localStorage.setItem(FONT_SIZE_KEY, settings.font_size)
  }, [settings])

  // Somebody who gets emails and is in another time zone now gets them by the clock there.
  const { mutate: saveEmail } = useEmailChoice()
  const zone = settings?.email?.timezone
  useEffect(() => {
    if (zone && zone !== deviceTimeZone() && !isOffline()) saveEmail({ timezone: deviceTimeZone() })
  }, [zone, saveEmail])

  return <>{children}</>
}
