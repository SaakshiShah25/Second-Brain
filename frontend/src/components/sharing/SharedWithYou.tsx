import { useNavigate } from 'react-router-dom'
import { useSharedWithMe } from '../../api/sharing'
import { getInitiativeStyle } from '../../lib/initiativeStyle'
import { hue } from '../../lib/kinds'
import { SpaceIcon } from '../IconTile'
import { TileFrame, TILES } from '../SpaceTile'

// Under your own spaces: the ones other people shared with you. They open on a page of their own.
export default function SharedWithYou() {
  const { data } = useSharedWithMe()
  const navigate = useNavigate()
  if (!data?.spaces.length) return null
  return (
    <section className="mt-6" aria-label="Shared with you">
      <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">Shared with you</h2>
      <div className={TILES}>
        {data.spaces.map((s) => (
          <TileFrame key={s.id} icon={<SpaceIcon space={s} />} color={getInitiativeStyle(s)?.color ?? hue('grey')} name={s.name} main={`From ${s.owner}`} sub={s.role === 'edit' ? 'You can edit' : 'You can look'} onOpen={() => navigate(`/shared/${s.id}`)} />
        ))}
      </div>
    </section>
  )
}
