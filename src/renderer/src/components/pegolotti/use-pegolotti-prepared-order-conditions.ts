import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId
} from '../../../../shared/pegolotti'
import type { PegolottiSupplierCart } from '../../../../shared/pegolotti-catalogue'
import type { PegolottiPreparedCheckoutApi } from './PegolottiPreparedCheckoutActions'

export function usePegolottiPreparedOrderConditions(
  api: PegolottiPreparedCheckoutApi,
  profileId: string,
  supplierIds: readonly PegolottiLiveSupplierId[]
) {
  const activeProfile = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const idsKey = JSON.stringify(supplierIds)
  const ids = useMemo(() => {
    const values: unknown = JSON.parse(idsKey)
    return Array.isArray(values) ? values.filter(isPegolottiLiveSupplierId) : []
  }, [idsKey])
  const key = JSON.stringify([profileId, idsKey])
  const [read, setRead] = useState<{
    key: string
    carts: Map<PegolottiLiveSupplierId, PegolottiSupplierCart | null>
  }>()
  useEffect(() => {
    if (!api.readSupplierCart || switching || activeProfile !== profileId) {
      return
    }
    let active = true
    const revisions = new Map<PegolottiLiveSupplierId, number>()
    const refresh = (supplierId?: PegolottiLiveSupplierId) => {
      for (const id of ids.filter((id) => !supplierId || id === supplierId)) {
        const revision = (revisions.get(id) ?? 0) + 1
        revisions.set(id, revision)
        void api
          .readSupplierCart?.(id)
          .catch(() => null)
          .then((cart) => {
            if (!active || revisions.get(id) !== revision) {
              return
            }
            setRead((previous) => {
              const carts = new Map<PegolottiLiveSupplierId, PegolottiSupplierCart | null>([
                ...(previous?.key === key ? previous.carts : []),
                [id, cart?.supplierId === id ? cart : null]
              ])
              return { key, carts }
            })
          })
      }
    }
    refresh()
    const unsubscribe = api.onSupplierChange?.(refresh)
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [api, profileId, activeProfile, switching, ids, key])
  return read?.key === key && !switching && activeProfile === profileId ? read.carts : undefined
}
