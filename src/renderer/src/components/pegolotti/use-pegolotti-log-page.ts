import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { createCoalescingKeyedRunner } from '../../../../shared/concurrency/coalescing-keyed-runner'
import type { PegolottiLogFilters, PegolottiLogPage } from '../../../../shared/pegolotti-logs'

type LogReader = Pick<NonNullable<Window['api']['pegolotti']>, 'logs' | 'onLogsChange'>

export function usePegolottiLogPage(
  api: LogReader,
  profileId: string | null,
  filters: PegolottiLogFilters,
  reload: number,
  configured: boolean
) {
  const query = useMemo(
    () => ({ profileId, filters, reload, configured }),
    [profileId, filters, reload, configured]
  )
  const [result, setResult] = useState<{
    query: typeof query
    page: PegolottiLogPage | null
  }>()
  const [newer, setNewer] = useState<typeof query>()

  useEffect(() => {
    if (!query.profileId) {
      return
    }
    const profile = query.profileId
    let alive = true
    const queued = createCoalescingKeyedRunner<void>()
    const current = (): boolean => {
      const state = useAppStore.getState()
      return alive && state.activeOrcaProfileId === profile && !state.orcaProfileSwitching
    }
    function load(): void {
      void queued(profile, 'page', async () => {
        if (!current()) {
          return
        }
        try {
          const page = await api.logs(query.filters)
          if (current()) {
            setResult({ query, page })
          }
        } catch {
          if (current()) {
            setResult({ query, page: null })
          }
        }
      })
    }
    const unsubscribe = api.onLogsChange(() => {
      if (current()) {
        if (query.filters.offset) {
          setNewer(query)
        } else {
          load()
        }
      }
    })
    load()
    return () => {
      alive = false
      unsubscribe()
    }
  }, [api, query])

  return {
    page: result?.query === query ? result.page : null,
    error: result?.query === query && result.page === null,
    newer: newer === query
  }
}
