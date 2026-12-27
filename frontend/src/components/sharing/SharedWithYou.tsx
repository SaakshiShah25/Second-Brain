import { useNavigate } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { useSharedWithMe } from '../../api/sharing'
import { getInitiativeStyle, initiativeBadgeStyle } from '../../lib/initiativeStyle'
import { tint } from '../../lib/taskOptions'

// Under your own spaces: the ones other people shared with you. They open on a page of their own.
export default function SharedWithYou() {
  const { data } = useSharedWithMe()
  const navigate = useNavigate()
  if (!data?.spaces.length) return null
  return (
    <section className="mt-6" aria-label="Shared with you">
      <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">Shared with you</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
        {data.spaces.map((s) => {
          const style = getInitiativeStyle(s)
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => navigate(`/shared/${s.id}`)}
              className="pressable flex min-h-[7rem] flex-col rounded-3xl border border-border bg-bg-card p-3.5 text-left shadow-card"
              style={style ? { backgroundImage: `linear-gradient(160deg, ${tint(style.color, 14)}, transparent 62%)` } : undefined}
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={style ? initiativeBadgeStyle(style.color) : undefined}>
                {style ? <style.Icon size={18} strokeWidth={2.1} /> : <FileText size={18} />}
              </span>
              <span className="mt-2.5 line-clamp-2 text-[1.0625rem] font-semibold leading-tight tracking-tight">{s.name}</span>
              <span className="mt-auto pt-2 text-[0.8125rem] text-text-muted">{s.owner} · {s.role === 'edit' ? 'can edit' : 'can look'}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
