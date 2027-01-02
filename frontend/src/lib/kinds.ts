import { AudioLines, Bell, Brain, Cake, CalendarDays, CircleCheckBig, FileText, Flame, FolderLock, Hourglass, LineChart, Link2, List, MessageCircleQuestion, Mic, NotebookText, Plus, UsersRound, type LucideIcon } from 'lucide-react'

// One icon and one colour for each kind of thing, the same on every screen: a to-do looks like a to-do on You, on Home, in a space and in
// an answer. Drawn by components/IconTile. Colours are the --sb-fun-* hues (styles/index.css).
export const KINDS = {
  todo: { icon: CircleCheckBig, color: 'red' },
  list: { icon: List, color: 'green' },
  note: { icon: NotebookText, color: 'violet' },
  reminder: { icon: Bell, color: 'orange' },
  link: { icon: Link2, color: 'blue' },
  person: { icon: UsersRound, color: 'pink' },
  meeting: { icon: AudioLines, color: 'sky' },
  document: { icon: FolderLock, color: 'sun' },
  calendar: { icon: CalendarDays, color: 'teal' },
  memory: { icon: Brain, color: 'orange' },
  birthday: { icon: Cake, color: 'pink' },
  ask: { icon: MessageCircleQuestion, color: 'blue' },
  talk: { icon: Mic, color: 'teal' },
  habit: { icon: Flame, color: 'orange' },
  counter: { icon: Plus, color: 'teal' },
  tracker: { icon: LineChart, color: 'sky' },
  countdown: { icon: Hourglass, color: 'sun' },
  other: { icon: FileText, color: 'grey' }, // "Others": what is in no space
} satisfies Record<string, { icon: LucideIcon; color: string }>

export type Kind = keyof typeof KINDS
export const hue = (color: string) => `var(--sb-fun-${color})`
/** A space's own colour, brought to the same softness as the hues above, in both themes. */
export const spaceHue = (color: string) => `color-mix(in srgb, ${color} var(--sb-hue-keep), var(--sb-hue-toward))`
/** The same colour at full strength, for the one that is chosen. */
export const vividHue = (color: string) => `color-mix(in srgb, ${color} var(--sb-vivid-keep), var(--sb-vivid-toward))`
