import { useCallback, useEffect, useRef, useState } from 'react'
import { useMountedGuard } from '@/hooks/useMountedRef'
import type {
  PegolottiSupplierRecords,
  PegolottiSupplierRecordsScope
} from '../../../../shared/pegolotti-supplier-records'
import type { PegolottiMetroInvoiceBackfill } from '../../../../shared/pegolotti-metro-invoice-backfill'

export function usePegolottiSupplierRecords(
  api: Pick<
    NonNullable<Window['api']['pegolotti']>,
    'supplierRecords' | 'metroInvoiceBackfill' | 'onSupplierChange'
  >,
  view: PegolottiSupplierRecordsScope
) {
  const [recordsState, setRecordsState] = useState<{
    data: PegolottiSupplierRecords
    refreshedDay: string
    revision: number
  } | null>(null)
  const records = recordsState?.data
  const [metroBackfill, setMetroBackfill] = useState<PegolottiMetroInvoiceBackfill | null>(null)
  const [loadError, setLoadError] = useState(false)
  const mounted = useMountedGuard()
  const latestRefresh = useRef(0)
  const showMetroBackfill = view === 'suppliers' || view === 'invoices'
  const refresh = useCallback(async () => {
    const request = (latestRefresh.current += 1)
    const [recordsResult, backfillResult] = await Promise.allSettled([
      api.supplierRecords(view),
      showMetroBackfill ? api.metroInvoiceBackfill?.() : null
    ])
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
    setMetroBackfill(backfillResult.status === 'fulfilled' ? (backfillResult.value ?? null) : null)
  }, [api, mounted, showMetroBackfill, view])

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

  return { recordsState, records, metroBackfill, loadError, refresh }
}
