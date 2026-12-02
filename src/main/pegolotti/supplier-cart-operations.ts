import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiSupplierCheckoutInput } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import {
  assertSupplierCartAdapter,
  projectSupplierCartRead,
  readSupplierCartEvidence
} from './supplier-cart-intents'

export async function openVerifiedSupplierCheckout(
  { profileId, supplierId, proof }: PegolottiSupplierCheckoutInput,
  adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
  account: (supplier: SupplierAdapter) => Promise<string>,
  assertActiveProfile: () => void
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
  const evidence = await readSupplierCartEvidence(supplierId, adapter, async () => accountKey)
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
  return supplier.openCheckout(accountKey, assertCurrent)
}

export async function withSupplierCartOperation<T>(
  supplierId: PegolottiLiveSupplierId,
  changing: Set<PegolottiLiveSupplierId>,
  promotionsRunning: (id: PegolottiLiveSupplierId) => boolean,
  action: () => Promise<T>
): Promise<T> {
  if (promotionsRunning(supplierId)) {
    throw new Error('Le relevé des promotions de ce fournisseur est déjà en cours.')
  }
  if (changing.has(supplierId)) {
    throw new Error('Une modification de ce panier est déjà en cours.')
  }
  changing.add(supplierId)
  try {
    return await action()
  } finally {
    changing.delete(supplierId)
  }
}
