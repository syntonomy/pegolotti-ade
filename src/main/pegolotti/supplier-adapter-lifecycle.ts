import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierAdapter } from './supplier-adapter'

type Replacement = { documentRepair: boolean }

export function supplierAdapterLifecycle({
  adapters,
  persist,
  busy,
  analyzing,
  afterReplacement,
  afterReactivation,
  reschedule
}: {
  adapters: () => SupplierAdapter[]
  persist: (adapter: SupplierAdapter) => void
  busy: (id: PegolottiLiveSupplierId) => boolean
  analyzing: (id: PegolottiLiveSupplierId) => boolean
  afterReplacement: (id: PegolottiLiveSupplierId, archived: boolean, options?: Replacement) => void
  afterReactivation: (adapter: SupplierAdapter) => void
  reschedule: () => void
}) {
  const canReplaceSupplier = (id: PegolottiLiveSupplierId) => !busy(id)
  const canArchiveSupplier = (id: PegolottiLiveSupplierId) =>
    canReplaceSupplier(id) && !analyzing(id)
  const replaceSupplier = (adapter: SupplierAdapter, options?: Replacement) => {
    const suppliers = adapters()
    const { id } = adapter
    const index = suppliers.findIndex((supplier) => supplier.id === id)
    if (index === -1 || !isPegolottiLiveSupplierId(id) || !canReplaceSupplier(id)) {
      throw new Error('Ce connecteur est indisponible pour le redéploiement.')
    }
    persist(adapter)
    suppliers[index] = adapter
    afterReplacement(id, adapter.connectorArchived === true, options)
  }
  return {
    canReplaceSupplier,
    canArchiveSupplier,
    replaceSupplier,
    registerSupplier(adapter: SupplierAdapter): boolean {
      const suppliers = adapters()
      const index = suppliers.findIndex(({ id }) => id === adapter.id)
      if (index !== -1 && !suppliers[index]?.connectorArchived) {
        return false
      }
      persist(adapter)
      if (index === -1) {
        suppliers.push(adapter)
      } else {
        suppliers[index] = adapter
        afterReactivation(adapter)
      }
      return true
    },
    archiveSupplier(adapter: SupplierAdapter): void {
      replaceSupplier(adapter)
      reschedule()
    }
  }
}
