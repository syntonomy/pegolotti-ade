import { useEffect, useState } from 'react'

import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'

import type { PegolottiSupplierWorkDetail } from '../../../../shared/pegolotti-supplier-collection-activity'

import { shareProfileActivityFeed } from './world/profile-activity-feed'
import { supplierCollectionActivitySource } from './world/supplier-collection-activity-feed'

export function useSupplierWorkDetail(supplierId: PegolottiLiveSupplierId) {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const [latest, setLatest] = useState<{
    profileId: string
    detail: PegolottiSupplierWorkDetail | null
  }>()
  useEffect(() => {
    const api = window.api?.pegolotti
    if (!profileId || !api?.supplierWorkDetail) {
      return
    }
    const subscribe = shareProfileActivityFeed(() =>
      supplierCollectionActivitySource(() => api.supplierWorkDetail(supplierId), supplierId)
    )
    return subscribe(profileId, (detail) => setLatest({ profileId, detail }))
  }, [supplierId, profileId])
  return {
    profileId,
    detail:
      latest?.profileId === profileId && latest?.detail?.supplierId === supplierId
        ? latest.detail
        : null
  }
}
