import type { Theme } from '../api/types'

// The colours of the app (styles/index.css, data-palette). Kept on this device: a phone and a laptop may differ.
// `bg` and `accent` are what the little previews in Settings and the phone's status bar need; they must match index.css.
export const PALETTES = [
  { id: 'clay', name: 'Clay', light: { bg: '#faf6f0', text: '#2b2622', accent: '#a84b28' }, dark: { bg: '#1a1715', text: '#f1ebe3', accent: '#e8916b' } },
  { id: 'dusk', name: 'Dusk', light: { bg: '#f6f7f9', text: '#232a33', accent: '#3f6795' }, dark: { bg: '#14181d', text: '#e8edf3', accent: '#8db4e2' } },
  { id: 'lagoon', name: 'Lagoon', light: { bg: '#f5f8f8', text: '#1f2c2f', accent: '#226f7f' }, dark: { bg: '#121919', text: '#e6efef', accent: '#6fbccb' } },
  { id: 'rose', name: 'Rosewood', light: { bg: '#fbf6f5', text: '#2e2427', accent: '#a24660' }, dark: { bg: '#1b1517', text: '#f3e9eb', accent: '#e58fa4' } },
] as const

export type PaletteId = (typeof PALETTES)[number]['id']
const KEY = 'confia.palette'

export function currentPalette(): PaletteId {
  const saved = localStorage.getItem(KEY)
  return PALETTES.find((p) => p.id === saved)?.id ?? 'clay'
}

export const paletteColors = (id: PaletteId, theme: Theme) => PALETTES.find((p) => p.id === id)![theme]

/** Puts the palette on the page, and the phone's status bar in its paper colour. */
export function applyPalette(theme: Theme) {
  const id = currentPalette()
  document.documentElement.dataset.palette = id
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = paletteColors(id, theme).bg))
}

export function choosePalette(id: PaletteId, theme: Theme) {
  localStorage.setItem(KEY, id)
  applyPalette(theme)
}
