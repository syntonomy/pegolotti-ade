import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../pegolotti-supplier-id-schema'

export const supplierReadAccess = z.partialRecord(pegolottiLiveSupplierIdSchema, z.boolean())

const retiredReadAccessKey = /^pegolotti[A-Z][A-Za-z]*ReadAccess$/

// Folds settings written before supplier permissions moved into one connector map.
export function normalizeStoredSupplierPermissions(candidate: unknown): unknown {
  if (!candidate || typeof candidate !== 'object') {
    return candidate
  }
  const { pegolottiConnectorReadAccess, pegolottiManagedRole, ...stored } = candidate as Record<
    string,
    unknown
  >
  const bot = Object.fromEntries(
    Object.entries(stored).filter(([key]) => !retiredReadAccessKey.test(key))
  )
  return {
    ...bot,
    pegolottiManagedRole:
      typeof pegolottiManagedRole === 'string' && pegolottiManagedRole.endsWith('-purchasing')
        ? 'supplier-watch'
        : pegolottiManagedRole,
    pegolottiConnectorReadAccess: supplierReadAccess.safeParse(pegolottiConnectorReadAccess).data
  }
}
