import { useCallback, useEffect, useState } from 'react'

type SupplierChanges = Pick<NonNullable<Window['api']['pegolotti']>, 'onSupplierChange'>

const supplierRefreshDelayMs = 250

// Store lists reload after local edits and, debounced, after supplier data changes.
export function usePegolottiStoreCatalogueRevision(
  api: SupplierChanges,
  profileId: string | null
): [number, () => void] {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  useEffect(() => {
    if (!profileId) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = api.onSupplierChange(() => {
      if (timer == null) {
        timer = setTimeout(() => {
          timer = undefined
          refresh()
        }, supplierRefreshDelayMs)
      }
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [api, profileId, refresh])
  return [revision, refresh]
}
