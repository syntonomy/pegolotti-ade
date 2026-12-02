import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../pegolotti-supplier-id-schema'

export const supplierReadAccess = z.partialRecord(pegolottiLiveSupplierIdSchema, z.boolean())

export function normalizeStoredSupplierPermissions(candidate: unknown): unknown {
  if (!candidate || typeof candidate !== 'object') {
    return candidate
  }
  const {
    pegolottiBullaysReadAccess,
    pegolottiHalalFoodServiceReadAccess,
    pegolottiMetroReadAccess,
    pegolottiConnectorReadAccess,
    pegolottiManagedRole,
    ...bot
  } = candidate as Record<string, unknown>
  const previousGrants = {
    bullays: pegolottiBullaysReadAccess,
    'halal-food-service': pegolottiHalalFoodServiceReadAccess,
    metro: pegolottiMetroReadAccess
  }
  const grants = Object.entries(previousGrants).filter(([, access]) => typeof access === 'boolean')
  const currentGrants = supplierReadAccess.safeParse(pegolottiConnectorReadAccess).data
  return {
    ...bot,
    pegolottiManagedRole:
      pegolottiManagedRole === 'bullays-purchasing' ? 'supplier-watch' : pegolottiManagedRole,
    pegolottiConnectorReadAccess: grants.length
      ? { ...Object.fromEntries(grants), ...currentGrants }
      : currentGrants
  }
}
