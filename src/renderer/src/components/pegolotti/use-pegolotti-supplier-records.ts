import { useCallback, useEffect, useRef, useState } from 'react'
import { useMountedGuard } from '@/hooks/useMountedRef'
import type {
  PegolottiSupplierRecords,
  PegolottiSupplierRecordsScope
} from '../../../../shared/pegolotti-supplier-records'

export function usePegolottiSupplierRecords(
  api: Pick<NonNullable<Window['api']['pegolotti']>, 'supplierRecords' | 'onSupplierChange'>,
  view: PegolottiSupplierRecordsScope
) {
  const [recordsState, setRecordsState] = useState<{
    data: PegolottiSupplierRecords
    refreshedDay: string
    revision: number
  } | null>(null)
  const records = recordsState?.data
  const [loadError, setLoadError] = useState(false)
  const mounted = useMountedGuard()
  const latestRefresh = useRef(0)
  const refresh = useCallback(async () => {
    const request = (latestRefresh.current += 1)
    const [recordsResult] = await Promise.allSettled([api.supplierRecords(view)])
    if (!mounted() || request !== latestRefresh.current) {
      return
    }
    if (recordsResult.status === 'fulfilled') {
      setRecordsState({
        data: recordsResult.value,
        refreshedDay: new Date().toDateString(),
        revision: request
      })
      setLoadError(false)
    } else {
      setLoadError(true)
    }
  }, [api, mounted, view])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const refreshVisible = (): void => {
      if (document.visibilityState === 'visible') {
        void refresh()
      }
    }
    void refresh()
    const unsubscribe = api.onSupplierChange(() => {
      if (timer == null) {
        timer = setTimeout(() => {
          timer = undefined
          refreshVisible()
        }, 200)
      }
    })
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [api, refresh])

  return { recordsState, records, loadError, refresh }
}
