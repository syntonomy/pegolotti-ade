import { useEffect, useState } from 'react'

const unavailable = { status: 'unavailable', reason: 'read-failed' } as const

export function usePegolottiRecordRead<TInput, TResult>(
  read: (request: TInput) => Promise<TResult>,
  request: TInput | null,
  reloadVersion = 0
) {
  const [loaded, setLoaded] = useState<{
    request: TInput
    reloadVersion: number
    result: TResult | typeof unavailable
  }>()
  useEffect(() => {
    if (!request) {
      return
    }
    let active = true
    const save = (result: TResult | typeof unavailable) => {
      if (active) {
        setLoaded({ request, reloadVersion, result })
      }
    }
    void read(request).then(save, () => save(unavailable))
    return () => {
      active = false
    }
  }, [read, request, reloadVersion])
  return loaded && loaded.request === request && loaded.reloadVersion === reloadVersion
    ? loaded.result
    : undefined
}
