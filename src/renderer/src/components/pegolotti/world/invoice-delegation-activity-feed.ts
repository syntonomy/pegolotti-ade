import { subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import type { PegolottiInvoiceDelegationActivity } from '../../../../../shared/pegolotti-invoice-delegation-link'
import { shareProfileActivityFeed } from './profile-activity-feed'

export const subscribeToInvoiceDelegationActivity =
  shareProfileActivityFeed<PegolottiInvoiceDelegationActivity>(() => {
    const api = window.api?.pegolotti
    const profileId = useAppStore.getState().activeOrcaProfileId
    if (
      typeof api?.invoiceDelegationActivity !== 'function' ||
      typeof api.onInvoiceDelegationRecorded !== 'function' ||
      !profileId
    ) {
      return undefined
    }
    let generation = 0
    let lastKnown: PegolottiInvoiceDelegationActivity | null = null
    const read = async () => {
      const request = ++generation
      const update = await api.invoiceDelegationActivity()
      if (request !== generation || update.profileId !== profileId) {
        throw new Error('Le suivi de cette affectation a changé.')
      }
      if (update.activity) {
        lastKnown = update.activity
      }
      return update
    }
    return {
      read,
      subscribe: (callback) => {
        const refresh = () => void read().then(callback, () => {})
        const cleanups = [
          api.onInvoiceDelegationRecorded((changedProfileId) => {
            if (changedProfileId === profileId) {
              refresh()
            }
          }),
          subscribeToBotChanges(refresh)
        ]
        const stopWorkers = window.api?.runtime?.onOrchestrationSessionWorkersChanged?.(
          ({ sessionId }) => {
            if (sessionId === lastKnown?.coordinatorSessionId) {
              refresh()
            }
          }
        )
        if (stopWorkers) {
          cleanups.push(stopWorkers)
        }
        const stopSuppliers = api.onSupplierChange?.((supplierId) => {
          if (!lastKnown || supplierId === lastKnown.supplierId) {
            refresh()
          }
        })
        if (stopSuppliers) {
          cleanups.push(stopSuppliers)
        }
        return () => {
          generation++
          cleanups.forEach((stop) => stop())
        }
      }
    }
  })
