import { useEffect, useRef } from 'react'
import { celebrate } from '../lib/celebrate'
import { allJustDone } from '../lib/allJustDone'

// Put beside a section or a list: confetti the moment the last open thing in it is ticked.
export default function Celebrate({ items }: { items: { id: number; done: boolean }[] }) {
  const was = useRef(items)
  useEffect(() => {
    if (allJustDone(was.current, items)) celebrate(items.length)
    was.current = items
  })
  return null
}
