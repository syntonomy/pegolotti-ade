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
    supplierId: PegolottiLiveSupplierId
    detail: PegolottiSupplierWorkDetail | null
  }>()
  const readable = Boolean(window.api?.pegolotti?.supplierWorkDetail)
  useEffect(() => {
    const api = window.api?.pegolotti
    if (!profileId || !api?.supplierWorkDetail) {
      return
    }
    // A failed read settles the loading line; a later failed refresh keeps the last detail.
    const read = () =>
      api.supplierWorkDetail(supplierId).catch(() => ({ profileId, activity: null }))
    const subscribe = shareProfileActivityFeed(() =>
      supplierCollectionActivitySource(read, supplierId)
    )
    return subscribe(profileId, (detail) =>
      setLatest((previous) =>
        !detail &&
        previous?.detail &&
        previous.profileId === profileId &&
        previous.supplierId === supplierId
          ? previous
          : { profileId, supplierId, detail }
      )
    )
  }, [supplierId, profileId])
  const current = latest?.profileId === profileId && latest?.supplierId === supplierId
  const detail = current && latest.detail?.supplierId === supplierId ? latest.detail : null
  return { profileId, detail, loaded: !readable || !profileId || current }
}
