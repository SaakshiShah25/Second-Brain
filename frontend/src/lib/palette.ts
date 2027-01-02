import type { Theme } from '../api/types'

// The colours of the app (styles/index.css, data-palette). Kept on this device: a phone and a laptop may differ.
// `bg` and `accent` are what the little previews in Settings and the phone's status bar need; they must match index.css.
export const PALETTES = [
  { id: 'clay', name: 'Clay', light: { bg: '#ffffff', text: '#18181b', accent: '#c4421a' }, dark: { bg: '#121213', text: '#f4f4f5', accent: '#ff9166' } },
  { id: 'dusk', name: 'Blue', light: { bg: '#ffffff', text: '#18181b', accent: '#2563c9' }, dark: { bg: '#121213', text: '#f4f4f5', accent: '#86b4f8' } },
  { id: 'lagoon', name: 'Lagoon', light: { bg: '#ffffff', text: '#18181b', accent: '#0c7489' }, dark: { bg: '#121213', text: '#f4f4f5', accent: '#62c3d6' } },
  { id: 'rose', name: 'Rose', light: { bg: '#ffffff', text: '#18181b', accent: '#c22f5c' }, dark: { bg: '#121213', text: '#f4f4f5', accent: '#f88fab' } },
] as const

export type PaletteId = (typeof PALETTES)[number]['id']
const KEY = 'confia.palette'

export function currentPalette(): PaletteId {
  const saved = localStorage.getItem(KEY)
  return PALETTES.find((p) => p.id === saved)?.id ?? 'clay'
}

export const paletteColors = (id: PaletteId, theme: Theme) => PALETTES.find((p) => p.id === id)![theme]

/** Puts the palette on the page, and the phone's status bar in the page's colour. */
export function applyPalette(theme: Theme) {
  const id = currentPalette()
  document.documentElement.dataset.palette = id
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = paletteColors(id, theme).bg))
}

export function choosePalette(id: PaletteId, theme: Theme) {
  localStorage.setItem(KEY, id)
  applyPalette(theme)
}
