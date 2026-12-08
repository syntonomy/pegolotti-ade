import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import type { PegolottiSupplierDirectoryEntry } from '../../../../shared/pegolotti'

type Api = Partial<
  Pick<
    NonNullable<Window['api']['pegolotti']>,
    'supplierDirectory' | 'onSupplierChange' | 'connectorRequests' | 'onLogsChange'
  >
>

const emptyDirectory: readonly PegolottiSupplierDirectoryEntry[] = []

export function usePegolottiSupplierDirectory(
  api?: Api
): readonly PegolottiSupplierDirectoryEntry[] {
  return usePegolottiSupplierDirectoryState(api).suppliers
}

export function usePegolottiSupplierDirectoryState(api?: Api) {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const [read, setRead] = useState<{
    api: Api
    profileId: string | null
    suppliers: readonly PegolottiSupplierDirectoryEntry[]
    failed: boolean
    activationPending: boolean
  }>()
  useEffect(() => {
    if (!api?.supplierDirectory || switching) {
      return
    }
    let active = true
    let generation = 0
    const refresh = () => {
      const current = (generation += 1)
      void Promise.all([
        api.supplierDirectory?.(),
        api.connectorRequests?.().catch(() => undefined)
      ])
        .then(([items, requests]) => {
          if (Array.isArray(items) && active && generation === current) {
            setRead({
              api,
              profileId,
              suppliers: items,
              failed: false,
              activationPending:
                requests?.profileId === profileId &&
                requests.requests.some((request) => request.activationPending)
            })
          }
        })
        .catch(() => {
          if (active && generation === current) {
            setRead({
              api,
              profileId,
              suppliers: emptyDirectory,
              failed: true,
              activationPending: false
            })
          }
        })
    }
    refresh()
    const unsubscribe = api.onSupplierChange?.(refresh)
    const unsubscribeRequests = api.connectorRequests ? api.onLogsChange?.(refresh) : undefined
    return () => {
      active = false
      unsubscribe?.()
      unsubscribeRequests?.()
    }
  }, [api, profileId, switching])
  if (!switching && read && read.api === api && read.profileId === profileId) {
    return {
      suppliers: read.suppliers,
      status: read.failed ? 'failed' : 'ready',
      activationPending: read.activationPending
    } as const
  }
  return {
    suppliers: emptyDirectory,
    activationPending: false,
    status: api?.supplierDirectory ? 'loading' : 'failed'
  } as const
}
