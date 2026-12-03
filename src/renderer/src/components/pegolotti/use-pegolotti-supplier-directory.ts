import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import type { PegolottiSupplierDirectoryEntry } from '../../../../shared/pegolotti'

type Api = Partial<
  Pick<NonNullable<Window['api']['pegolotti']>, 'supplierDirectory' | 'onSupplierChange'>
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
  }>()
  useEffect(() => {
    if (!api?.supplierDirectory || switching) {
      return
    }
    let active = true
    let generation = 0
    const refresh = () => {
      const current = (generation += 1)
      void api
        .supplierDirectory?.()
        .then((items) => {
          if (Array.isArray(items) && active && generation === current) {
            setRead({ api, profileId, suppliers: items, failed: false })
          }
        })
        .catch(() => {
          if (active && generation === current) {
            setRead({ api, profileId, suppliers: emptyDirectory, failed: true })
          }
        })
    }
    refresh()
    const unsubscribe = api.onSupplierChange?.(refresh)
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [api, profileId, switching])
  if (!switching && read && read.api === api && read.profileId === profileId) {
    return { suppliers: read.suppliers, status: read.failed ? 'failed' : 'ready' } as const
  }
  return {
    suppliers: emptyDirectory,
    status: api?.supplierDirectory ? 'loading' : 'failed'
  } as const
}
