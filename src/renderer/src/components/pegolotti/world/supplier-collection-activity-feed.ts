import type { PegolottiSupplierWork } from '../../../../../shared/pegolotti-supplier-collection-activity'
import type { PegolottiLiveSupplierId } from '../../../../../shared/pegolotti'
import { shareProfileActivityFeed } from './profile-activity-feed'

export const subscribeToSupplierCollectionActivity = shareProfileActivityFeed<
  readonly PegolottiSupplierWork[]
>(() => {
  const api = window.api?.pegolotti
  return api?.supplierCollectionActivity
    ? supplierCollectionActivitySource(api.supplierCollectionActivity)
    : undefined
})

export function supplierCollectionActivitySource<T>(
  read: () => Promise<{ profileId: string; activity: T | null }>,
  supplierId?: PegolottiLiveSupplierId
) {
  const api = window.api?.pegolotti
  if (!api) {
    return undefined
  }
  return {
    read,
    subscribe: (callback: (update: Awaited<ReturnType<typeof read>>) => void) => {
      let current = true
      let generation = 0
      const refresh = () => {
        const request = ++generation
        void read().then(
          (update) => {
            if (current && request === generation) {
              callback(update)
            }
          },
          () => {}
        )
      }
      const unsubscribeSupplier = api.onSupplierChange((changed) => {
        if (!supplierId || changed === supplierId) {
          refresh()
        }
      })
      const unsubscribeAutomation = window.api.automations?.onChanged(refresh)
      return () => {
        current = false
        unsubscribeSupplier()
        unsubscribeAutomation?.()
      }
    }
  }
}
