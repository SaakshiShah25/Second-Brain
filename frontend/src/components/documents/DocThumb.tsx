import { Lock } from 'lucide-react'
import { useDocumentThumbnail, type DocumentItem } from '../../api/documents'
import { categoryStyle, fileKind } from '../../lib/documentCategories'
import { needsPin } from './useUnlock'

// A document's picture, or a tile with its category's icon - also while the app PIN is still to be entered for it.
export default function DocThumb({ doc, className = '', iconSize = 26 }: { doc: DocumentItem; className?: string; iconSize?: number }) {
  const hidden = needsPin(doc)
  const { data: url } = useDocumentThumbnail(doc.id, doc.has_thumbnail && !hidden)
  const cat = categoryStyle(doc.category)
  return (
    <span className={`relative flex items-center justify-center overflow-hidden ${className}`} style={{ backgroundColor: `${cat.color}14` }}>
      {url && !hidden ? <img src={url} alt="" className="h-full w-full object-cover object-top" draggable={false} /> : <cat.icon size={iconSize} strokeWidth={1.7} style={{ color: cat.color }} />}
      {iconSize > 22 && (
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[0.625rem] font-semibold tracking-wide text-white">
          {doc.locked && <Lock size={9} strokeWidth={2.6} />}
          {fileKind(doc.mime_type, doc.file_name)}
        </span>
      )}
    </span>
  )
}
