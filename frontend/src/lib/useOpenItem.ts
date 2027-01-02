import { useEffect, useState } from 'react'
import type { Task } from '../api/types'
import { useAsked } from './useAsked'

/** Which item's sheet is open on a page. Arriving with ?open=<id> (a chat answer, a receipt, an email) opens that item, and `onClose`
 * is told it came that way, so the page can show where the item is. */
export function useOpenItem(tasks: Task[], onClose: (task: Task, arrived: boolean) => void) {
  const [asked, setAsked] = useAsked()
  const [openId, setOpenId] = useState<number | null>(null)
  const arrivedFor = Number(asked) || null
  useEffect(() => {
    if (arrivedFor) setOpenId(null) // asked for while another one was open
  }, [arrivedFor])
  const id = openId ?? arrivedFor
  const active = id == null ? null : (tasks.find((t) => t.id === id) ?? null)

  function close() {
    setOpenId(null)
    setAsked(null)
    if (active) onClose(active, openId === null)
  }

  return { active, arrived: openId === null && !!active, open: (task: Task) => setOpenId(task.id), close }
}
