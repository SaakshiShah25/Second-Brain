// The app's fun hues (index.css --sb-fun-*, which brighten in the dark
// theme) - picked deterministically via
// person.id so the same person always gets the same color (Clay/Slack-
// style per-person variety in a list). Solid, like every icon tile.
const PALETTE = [
  'var(--sb-fun-orange)',
  'var(--sb-fun-sky)',
  'var(--sb-fun-pink)',
  'var(--sb-fun-teal)',
  'var(--sb-fun-sun)',
  'var(--sb-fun-blue)',
  'var(--sb-fun-red)',
  'var(--sb-fun-green)',
  'var(--sb-fun-violet)',
]
export const personColor = (id: number) => PALETTE[id % PALETTE.length]

const SIZES = {
  sm: 'h-8 w-8 text-xs',
  contact: 'h-10 w-10 text-[0.875rem]',
  md: 'h-11 w-11 text-[0.9375rem]',
  lg: 'h-20 w-20 text-2xl',
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0][0].toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

interface AvatarProps {
  id: number
  name: string
  size?: keyof typeof SIZES
}

export default function Avatar({ id, name, size = 'md' }: AvatarProps) {
  return (
    <div
      className={`flex flex-shrink-0 items-center justify-center rounded-full font-semibold ${SIZES[size]}`}
      style={{ backgroundColor: personColor(id), color: 'var(--sb-bg-card)' }}
    >
      {initials(name)}
    </div>
  )
}
