import { useEffect, useState } from 'react'
import type { PegolottiDiscoveryProduct } from '../../../../../shared/pegolotti-supplier-discovery'

const NONE: readonly PegolottiDiscoveryProduct[] = []

/** The store articles whose new supplier offers are being watched, kept current. */
export function usePegolottiDiscoveryWatches(
  profileId: string | null
): readonly PegolottiDiscoveryProduct[] {
  const [watches, setWatches] = useState<{
    profileId: string
    products: readonly PegolottiDiscoveryProduct[]
  }>()
  useEffect(() => {
    const api = window.api.pegolotti?.supplierDiscovery
    if (!api || !profileId) {
      return
    }
    let current = true
    const read = (): void => {
      void api.inbox(profileId).then(
        ({ products }) => {
          if (current) {
            setWatches({ profileId, products: products.filter(({ enabled }) => enabled) })
          }
        },
        () => {}
      )
    }
    read()
    const stop = api.onChanged((changedProfileId) => {
      if (changedProfileId === profileId) {
        read()
      }
    })
    return () => {
      current = false
      stop()
    }
  }, [profileId])
  return watches?.profileId === profileId ? watches.products : NONE
}
