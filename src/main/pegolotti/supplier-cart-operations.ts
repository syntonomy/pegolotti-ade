import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiSupplierCheckoutInput } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { withSupplierCartFailure } from './supplier-cart-failure'
import {
  assertSupplierCartAdapter,
  projectSupplierCartRead,
  readSupplierCartEvidence
} from './supplier-cart-intents'
import { withSupplierCartOperationReads } from './supplier-cart-operation-reads'

export async function openVerifiedSupplierCheckout(
  { profileId, supplierId, proof }: PegolottiSupplierCheckoutInput,
  adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
  account: (supplier: SupplierAdapter) => Promise<string>,
  assertActiveProfile: () => void,
  report?: PegolottiLogReporter
) {
  const supplier = adapter(supplierId)
  if (!supplier.openCheckout) {
    throw new Error('Ce fournisseur ne permet pas encore de poursuivre depuis Pegolotti.')
  }
  const assertCurrent = () => {
    assertActiveProfile()
    assertSupplierCartAdapter(adapter(supplierId) === supplier)
  }
  assertCurrent()
  const accountKey = await account(supplier)
  assertCurrent()
  const evidence = await readSupplierCartEvidence(
    supplierId,
    adapter,
    async () => accountKey,
    undefined,
    report
  )
  assertCurrent()
  const current = projectSupplierCartRead(profileId, evidence)
  if (!current.lines.some(({ quantity }) => quantity > 0)) {
    throw new Error('Le panier fournisseur est vide.')
  }
  if (
    proof.scopeFingerprint !== current.proof.scopeFingerprint ||
    proof.contentFingerprint !== current.proof.contentFingerprint
  ) {
    throw new Error('Le panier fournisseur a changé. Actualise-le avant de poursuivre.')
  }
  const open = supplier.openCheckout
  return withSupplierCartFailure(
    supplierId,
    report,
    () => open(accountKey, assertCurrent),
    assertCurrent
  )
}

// Owner cart actions go between a running pass's requests: the shared pacer keeps both spaced.
export async function withSupplierCartOperation<T>(
  supplierId: PegolottiLiveSupplierId,
  changing: Set<PegolottiLiveSupplierId>,
  action: () => Promise<T>
): Promise<T> {
  if (changing.has(supplierId)) {
    throw new Error('Une modification de ce panier est déjà en cours.')
  }
  changing.add(supplierId)
  try {
    return await withSupplierCartOperationReads(action)
  } finally {
    changing.delete(supplierId)
  }
}
