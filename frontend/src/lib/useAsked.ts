import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

/** What the address asks a page to open (?open=12): taken out of it at once, so neither Back nor a reload opens it again. */
export function useAsked(name = 'open') {
  const [params, setParams] = useSearchParams()
  const asked = params.get(name)
  const [value, setValue] = useState<string | null>(asked)
  useEffect(() => {
    if (!asked) return
    setValue(asked)
    setParams(
      (p) => {
        p.delete(name)
        return p
      },
      { replace: true },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])
  return [value, setValue] as const
}
