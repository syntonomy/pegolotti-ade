import type { SupplierIdentity } from '../supplier-adapter'
import type { PegolottiDatabaseClient } from './pegolotti-database-client'
import {
  databaseAuthority,
  databaseMethods,
  PEGOLOTTI_DATABASE_OPERATIONS
} from './pegolotti-database-client'
import type { PegolottiSupplierDatabaseDomains } from './pegolotti-database-domains'
import { PEGOLOTTI_DATABASE_AUTHORITY_ARGUMENTS } from './pegolotti-database-authority-arguments'
import type { AsyncDatabaseMethods } from './pegolotti-database-protocol'

export type Domain = keyof PegolottiSupplierDatabaseDomains
export type SupplierDatabaseRemote<K extends Domain> = AsyncDatabaseMethods<
  PegolottiSupplierDatabaseDomains[K],
  Extract<
    (typeof PEGOLOTTI_DATABASE_OPERATIONS)[K][number],
    keyof PegolottiSupplierDatabaseDomains[K]
  >
>

export function supplierStorageIdentity(supplier: SupplierIdentity): SupplierIdentity {
  const {
    id,
    name,
    description,
    invoiceImport,
    invoiceImportReason,
    invoiceChannel,
    orderHistory,
    orderSource,
    connector,
    connectorArchived,
    invoiceLineHeaders
  } = supplier
  return {
    id,
    name,
    description,
    invoiceImport,
    invoiceImportReason,
    invoiceChannel,
    orderHistory,
    orderSource,
    connector,
    connectorArchived,
    invoiceLineHeaders
  }
}

export function supplierDatabaseDomain<K extends Domain>(
  target: K,
  client: () => PegolottiDatabaseClient,
  identities: () => SupplierIdentity[]
): SupplierDatabaseRemote<K> {
  const operations = PEGOLOTTI_DATABASE_OPERATIONS[target]
  return databaseMethods<
    PegolottiSupplierDatabaseDomains[K],
    Extract<(typeof operations)[number], keyof PegolottiSupplierDatabaseDomains[K]>
  >(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the operation registry checks every name against its corresponding domain; this assertion preserves that indexed relationship.
    operations as unknown as readonly Extract<
      (typeof operations)[number],
      keyof PegolottiSupplierDatabaseDomains[K]
    >[],
    async (operation, args) => {
      let prepared = databaseAuthority(
        args,
        PEGOLOTTI_DATABASE_AUTHORITY_ARGUMENTS[target]?.[String(operation)] ?? []
      )
      if (
        target === 'suppliers' &&
        ['setSupplierIdentity', 'readSupplierAutomation', 'collectionReferences'].includes(
          String(operation)
        )
      ) {
        const supplier = prepared[0]
        if (!supplier || typeof supplier !== 'object' || !('id' in supplier)) {
          throw new Error('Fournisseur invalide.')
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this method receives SupplierIdentity through its typed public operation.
        prepared[0] = supplierStorageIdentity(supplier as SupplierIdentity)
      }
      if (target === 'catalogueProducts' && operation === 'importProgress') {
        const adapter = prepared[1]
        prepared[1] =
          adapter && typeof adapter === 'object' && 'catalogueSourceVersion' in adapter
            ? { catalogueSourceVersion: adapter.catalogueSourceVersion }
            : {}
      }
      if (target === 'recipeNeedBindings' && operation === 'bind') {
        prepared[3] = { pegolottiDatabaseRestaurantStore: true }
      }
      const result = await client().call(target, String(operation), prepared)
      if (target === 'suppliers' && operation === 'setSupplierIdentity') {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this argument was reduced to SupplierIdentity above before crossing the worker boundary.
        const identity = prepared[0] as SupplierIdentity
        const index = identities().findIndex(({ id }) => id === identity.id)
        if (index === -1) {
          identities().push(identity)
        } else {
          identities()[index] = identity
        }
      }
      return result
    }
  )
}
