import { Brain, CircleCheckBig, Compass, Dumbbell, Flame, Hourglass, Layers, MessageCircleQuestion, Mic, Rocket, Sparkles, Target, User, UtensilsCrossed, type LucideIcon } from 'lucide-react'
import { hue, KINDS, type Kind } from '../lib/kinds'
import { getInitiativeStyle } from '../lib/initiativeStyle'

const SIZES = {
  xs: { box: 'h-6 w-6 rounded-md', icon: 14 }, // beside one line of small text: a card's title, the sidebar
  sm: { box: 'h-8 w-8 rounded-lg', icon: 17 }, // a row of a menu
  md: { box: 'h-10 w-10 rounded-xl', icon: 20 }, // a row of its own thing: a space, a document
  lg: { box: 'h-12 w-12 rounded-xl', icon: 23 }, // beside a box you type in
}
// Icons are drawn on the same grid but don't fill it equally: a question bubble is much wider than a microphone. These are drawn a little
// smaller or larger, so that all of them look the same size in their tiles.
const EVEN = new Map<LucideIcon, number>([
  ...[Brain, CircleCheckBig, Compass, Dumbbell, Layers, MessageCircleQuestion, Rocket, Sparkles, Target, UtensilsCrossed].map((i) => [i, 0.92] as const),
  ...[Flame, Hourglass, Mic, User].map((i) => [i, 1.08] as const),
])
export type TileSize = keyof typeof SIZES

// The one way an icon stands in front of something. Filled with its colour, or `quiet` (grey) for rows that are only settings and actions.
export default function IconTile({ icon: Icon, color, size = 'md', quiet = false, danger = false, className = '' }: { icon: LucideIcon; color?: string; size?: TileSize; quiet?: boolean; danger?: boolean; className?: string }) {
  const { box, icon } = SIZES[size]
  const tone = danger ? 'var(--sb-danger)' : 'var(--sb-text-muted)'
  return (
    <span
      aria-hidden="true"
      className={`flex flex-shrink-0 items-center justify-center ${box} ${className}`}
      style={quiet || danger ? { background: `color-mix(in srgb, ${tone} 14%, transparent)`, color: tone } : { background: color ?? 'var(--sb-accent)', color: 'var(--sb-bg-card)' }}
    >
      <Icon size={Math.round(icon * (EVEN.get(Icon) ?? 1))} strokeWidth={2.1} className="overflow-visible" />
    </span>
  )
}

export function KindTile({ kind, size, className }: { kind: Kind; size?: TileSize; className?: string }) {
  return <IconTile icon={KINDS[kind].icon} color={hue(KINDS[kind].color)} size={size} className={className} />
}

/** A space's tile. null: "Others". */
export function SpaceIcon({ space, size, className }: { space: Parameters<typeof getInitiativeStyle>[0]; size?: TileSize; className?: string }) {
  const style = getInitiativeStyle(space)
  return style ? <IconTile icon={style.Icon} color={style.color} size={size} className={className} /> : <KindTile kind="other" size={size} className={className} />
}
