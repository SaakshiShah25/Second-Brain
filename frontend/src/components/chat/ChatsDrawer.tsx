import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CalendarCheck, Ellipsis, Pencil, Search, SquarePen, Trash2, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useChatSession } from '../../chat/ChatSessionContext'
import { useBackCloses } from '../../lib/backCloses'
import { groupChats } from '../../lib/chatGroups'
import type { Conversation } from '../../lib/conversations'
import { showError } from '../../lib/errorDialog'
import { matchesAll, tokens } from '../../lib/search'
import { useMyToday } from '../../lib/useMyToday'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import { Input } from '../fields'
import Sheet from '../Sheet'

// Every chat, in a panel that slides in from the left (swipe right on Home, or its button). A row is only its name: hold it, or tap its
// dots, to rename or delete it.
export default function ChatsDrawer({ open, onClose, onPick, panel, scrim }: { open: boolean; onClose: () => void; onPick: () => void; panel: RefObject<HTMLElement | null>; scrim: RefObject<HTMLDivElement | null> }) {
  const { chats, current, open: show, start, rename, remove } = useChatSession()
  const { count } = useMyToday()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<Conversation | null>(null)
  const [name, setName] = useState<string | null>(null) // being renamed
  const [deleting, setDeleting] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hold = useRef<number | undefined>(undefined)
  const held = useRef(false)
  const said = chats.filter((c) => c.count > 0)
  const words = tokens(query)
  const groups = groupChats(words.length ? said.filter((c) => matchesAll(words, [c.title, ...(c.messages ?? []).map((m) => m.content)])) : said)

  const close = useRef(onClose)
  close.current = onClose
  useBackCloses(onClose, open)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.sheet-panel') && close.current()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const line = 'pressable flex h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[1rem] font-medium'
  const pick = (go: () => void) => () => {
    go()
    onPick()
  }
  const askMenu = (c: Conversation) => {
    setName(null)
    setMenu(c)
  }

  return (
    <>
      {createPortal(
        <>
          <div ref={scrim} onClick={onClose} aria-hidden="true" className={`fixed inset-0 z-40 bg-[var(--sb-scrim)] transition-opacity duration-250 ${open ? '' : 'pointer-events-none opacity-0'}`} />
          <aside
            ref={panel}
            aria-label="Chats"
            inert={!open}
            className={`pt-safe pb-safe fixed inset-y-0 left-0 z-40 flex w-[84vw] max-w-[21rem] flex-col bg-bg transition-[transform,visibility] duration-250 ease-out ${open ? 'shadow-float' : 'invisible -translate-x-full'}`}
            style={{ touchAction: 'pan-y' }}
          >
            <div className="flex-shrink-0 px-3 pt-3">
              <button type="button" onClick={pick(start)} className={`${line} text-accent`}>
                <SquarePen size={20} strokeWidth={2} /> New chat
              </button>
              <button type="button" onClick={() => navigate('/my-today')} className={line}>
                <CalendarCheck size={20} strokeWidth={2} className="text-text-muted" />
                <span className="flex-1">My today</span>
                {count > 0 && <span className="text-[0.875rem] font-normal text-text-faint tabular-nums">{count}</span>}
              </button>
              {said.length > 5 && (
                <label className="relative mt-2 block">
                  <Search size={17} strokeWidth={2} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-text-faint" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search chats"
                    aria-label="Search chats"
                    className="h-11 w-full rounded-full bg-bg-elevated pr-10 pl-10 text-base placeholder:text-text-faint focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 [&::-webkit-search-cancel-button]:hidden"
                  />
                  {query && (
                    <button type="button" onClick={() => setQuery('')} aria-label="Clear" className="absolute top-0 right-0 flex h-11 w-11 items-center justify-center text-text-faint">
                      <X size={16} strokeWidth={2.2} />
                    </button>
                  )}
                </label>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-4">
              {groups.map((g) => (
                <section key={g.title} className="mb-4">
                  <h2 className="px-3 pb-1 text-[0.8125rem] font-medium text-text-faint">{g.title}</h2>
                  {g.chats.map((c) => (
                    <div key={c.id} className={`group flex items-center rounded-xl ${c.id === current.id ? 'bg-bg-elevated' : 'lg:hover:bg-bg-hover'}`}>
                      <button
                        type="button"
                        aria-current={c.id === current.id ? 'true' : undefined}
                        onClick={() => {
                          if (held.current) return void (held.current = false)
                          show(c.id)
                          onPick()
                        }}
                        onTouchStart={() => {
                          held.current = false
                          hold.current = window.setTimeout(() => {
                            held.current = true
                            askMenu(c)
                          }, 480)
                        }}
                        onTouchMove={() => window.clearTimeout(hold.current)}
                        onTouchEnd={() => window.clearTimeout(hold.current)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          askMenu(c)
                        }}
                        className="pressable h-11 min-w-0 flex-1 truncate px-3 text-left text-[0.9375rem] select-none [-webkit-touch-callout:none]"
                      >
                        {c.title || 'Chat'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Rename or delete ${c.title || 'this chat'}`}
                        onClick={() => askMenu(c)}
                        className={`pressable h-11 w-11 flex-shrink-0 items-center justify-center text-text-faint ${c.id === current.id ? 'flex' : 'sr-only focus-visible:not-sr-only lg:not-sr-only lg:flex lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100'}`}
                      >
                        <Ellipsis size={18} strokeWidth={2} className="mx-auto" />
                      </button>
                    </div>
                  ))}
                </section>
              ))}
              {groups.length === 0 && <p className="px-3 py-4 text-[0.9375rem] text-text-muted">{words.length ? 'No chat matches that.' : 'Your chats will be here.'}</p>}
            </div>
          </aside>
        </>,
        document.body,
      )}
      {menu && (
        <Sheet onClose={() => setMenu(null)} title={name === null ? <span className="line-clamp-2">{menu.title || 'Chat'}</span> : 'Rename chat'}>
          {name === null ? (
            <div className="-mx-2 flex flex-col">
              <button type="button" onClick={() => setName(menu.title)} className={line}>
                <Pencil size={19} strokeWidth={2} className="text-text-muted" /> Rename
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleting(menu.id)
                  setMenu(null)
                }}
                className={`${line} text-danger`}
              >
                <Trash2 size={19} strokeWidth={2} /> Delete
              </button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim()) rename(menu.id, name)
                setMenu(null)
              }}
            >
              <Input value={name} maxLength={100} autoFocus aria-label="Name of this chat" enterKeyHint="done" onChange={(e) => setName(e.target.value)} />
              <Button type="submit" variant="primary" block className="mt-3" disabled={!name.trim()}>
                Save
              </Button>
            </form>
          )}
        </Sheet>
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this chat?"
          message="Only the conversation is deleted. Notes and to-dos you saved in it stay. This cannot be undone."
          confirmLabel="Delete chat"
          busy={busy}
          busyLabel="Deleting…"
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setBusy(true)
            remove(deleting)
              .catch(showError)
              .finally(() => {
                setBusy(false)
                setDeleting(null)
              })
          }}
        />
      )}
    </>
  )
}
