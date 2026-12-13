import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { SupplierAdapter } from './supplier-adapter'

/** A catalogue kept by the new delivery stays imported instead of being reread from scratch. */
export type SupplierConnectorReplacement = { documentRepair: boolean; catalogueKept?: boolean }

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
  persist: (adapter: SupplierAdapter) => Promise<void>
  busy: (id: PegolottiLiveSupplierId) => boolean
  analyzing: (id: PegolottiLiveSupplierId) => boolean
  afterReplacement: (
    id: PegolottiLiveSupplierId,
    archived: boolean,
    options?: SupplierConnectorReplacement
  ) => void | Promise<void>
  afterReactivation: (adapter: SupplierAdapter) => void
  reschedule: () => Promise<void>
}) {
  const changing = new Set<PegolottiSupplierId>()
  const isChangingSupplier = (id: PegolottiSupplierId): boolean => changing.has(id)
  const canReplaceSupplier = (id: PegolottiLiveSupplierId) => !changing.has(id) && !busy(id)
  const canArchiveSupplier = (id: PegolottiLiveSupplierId) =>
    canReplaceSupplier(id) && !analyzing(id)

  async function replace(
    adapter: SupplierAdapter,
    options?: SupplierConnectorReplacement,
    archiving = false
  ): Promise<void> {
    const suppliers = adapters()
    const { id } = adapter
    const index = suppliers.findIndex((supplier) => supplier.id === id)
    if (
      index === -1 ||
      !isPegolottiLiveSupplierId(id) ||
      !canReplaceSupplier(id) ||
      (archiving && analyzing(id))
    ) {
      throw new Error('Ce connecteur est indisponible pour le redéploiement.')
    }
    const previous = suppliers[index]
    const assertCurrent = () => {
      if (suppliers[index] !== previous || busy(id) || (archiving && analyzing(id))) {
        throw new Error('Le connecteur a changé pendant le redéploiement.')
      }
    }
    changing.add(id)
    try {
      await withPegolottiDatabaseAuthority(assertCurrent, () => persist(adapter))
      assertCurrent()
      suppliers[index] = adapter
      await afterReplacement(id, adapter.connectorArchived === true, {
        documentRepair: options?.documentRepair === true,
        catalogueKept:
          options?.catalogueKept === true &&
          previous.catalogueSourceVersion === adapter.catalogueSourceVersion
      })
    } finally {
      changing.delete(id)
    }
  }
  return {
    isChangingSupplier,
    canReplaceSupplier,
    canArchiveSupplier,
    replaceSupplier: (adapter: SupplierAdapter, options?: SupplierConnectorReplacement) =>
      replace(adapter, options),
    async registerSupplier(adapter: SupplierAdapter): Promise<boolean> {
      const suppliers = adapters()
      const { id } = adapter
      const index = suppliers.findIndex((supplier) => supplier.id === id)
      const previous = suppliers[index]
      if (previous && !previous.connectorArchived) {
        return false
      }
      if (changing.has(id)) {
        throw new Error('Ce connecteur est en cours de redéploiement.')
      }
      const assertCurrent = () => {
        if (suppliers[index] !== previous || (isPegolottiLiveSupplierId(id) && busy(id))) {
          throw new Error('Le connecteur a changé pendant son rattachement.')
        }
      }
      changing.add(id)
      try {
        await withPegolottiDatabaseAuthority(assertCurrent, () => persist(adapter))
        assertCurrent()
        if (index === -1) {
          suppliers.push(adapter)
        } else {
          suppliers[index] = adapter
          afterReactivation(adapter)
        }
        return true
      } finally {
        changing.delete(id)
      }
    },
    async archiveSupplier(adapter: SupplierAdapter): Promise<void> {
      await replace(adapter, undefined, true)
      await reschedule()
    }
  }
}
