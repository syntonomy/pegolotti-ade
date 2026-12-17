import { createHash, randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCartChange,
  PegolottiSupplierCart,
  PegolottiSupplierCartProof
} from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import type { PegolottiCartExpectation } from './supplier-cart-expectation'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { withSupplierCartFailure } from './supplier-cart-failure'
import { withSupplierCartOperationReads } from './supplier-cart-operation-reads'

export type SupplierCartAuthorization = {
  adapter: SupplierAdapter['cart']
  accountProof: string
  productIdentity: string | null
  scope?: SupplierCartScopePin
}

export type SupplierCartScopePin = { profileId: string; fingerprint: string }

type CartIntent = {
  supplierId: PegolottiLiveSupplierId
  change: PegolottiCartChange
  line?: PegolottiSupplierCart['lines'][number]
  expected?: PegolottiCartExpectation
  authorization?: SupplierCartAuthorization
}

export type SupplierCartEvidence = {
  cart: PegolottiSupplierCart
  accountProof: string
  contextKey: readonly (string | null)[] | null
  establishment?: string
  cartIdentity?: string
  fulfillment?: { value: string; label: string }
}

export function assertSupplierCartAdapter(isCurrent: boolean): void {
  if (!isCurrent) {
    throw new Error('Le connecteur fournisseur a changé. Relance l’action.')
  }
}

export const readSupplierCartEvidence: typeof readEvidence = (...input) =>
  withSupplierCartOperationReads(() => readEvidence(...input))

async function readEvidence(
  supplierId: PegolottiLiveSupplierId,
  adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
  account: (supplier: SupplierAdapter) => Promise<string>,
  add?: { product: SupplierCatalogueProduct; quantity: number },
  report?: PegolottiLogReporter
): Promise<SupplierCartEvidence> {
  const supplier = adapter(supplierId)
  const cart = supplier.cart
  if (!cart) {
    throw new Error('Le panier de ce fournisseur est indisponible dans Pegolotti.')
  }
  const key = await account(supplier)
  assertSupplierCartAdapter(adapter(supplierId) === supplier)
  const observed = await withSupplierCartFailure(
    supplierId,
    report,
    async () =>
      cart.readWithContext
        ? cart.readWithContext(key, add)
        : {
            cart: await cart.read(key),
            contextKey: null,
            establishment: undefined,
            cartIdentity: undefined,
            fulfillment: undefined
          },
    () => assertSupplierCartAdapter(adapter(supplierId) === supplier)
  )
  assertSupplierCartAdapter(adapter(supplierId) === supplier)
  if (observed.cart.supplierId !== supplierId) {
    throw new Error('Le panier ne correspond pas à ce fournisseur.')
  }
  return {
    cart: observed.cart,
    accountProof: supplierCartAccountProof(supplierId, key, observed.contextKey),
    contextKey: observed.contextKey,
    establishment: observed.establishment,
    cartIdentity: observed.cartIdentity,
    fulfillment: observed.fulfillment
  }
}

export function supplierCartAccountProof(
  supplierId: PegolottiLiveSupplierId,
  accountKey: string,
  contextKey: readonly (string | null)[] | null
): string {
  return createHash('sha256')
    .update(JSON.stringify([supplierId, accountKey, contextKey]))
    .digest('hex')
}

export function projectSupplierCartRead(
  profileId: string,
  evidence: SupplierCartEvidence
): PegolottiSupplierCart & { proof: PegolottiSupplierCartProof } {
  const { supplierId, lines, totalCents, totalTaxBasis, fulfillment, orderConditions } =
    evidence.cart
  const content = lines
    .map(({ id, productId, quantity, variant, variantKey, amountCents, category }) =>
      JSON.stringify([
        id,
        productId,
        quantity,
        variant ?? null,
        variantKey ?? null,
        amountCents ?? null,
        category ?? null
      ])
    )
    .sort()
  const contentFingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        'pegolotti-cart-content-v2',
        totalCents ?? null,
        totalTaxBasis ?? null,
        fulfillment ?? null,
        content,
        orderConditions?.map(({ observedAt: _observedAt, ...condition }) => condition) ?? []
      ])
    )
    .digest('hex')
  return {
    supplierId,
    lines,
    ...(totalCents !== undefined && { totalCents }),
    ...(totalTaxBasis !== undefined && { totalTaxBasis }),
    ...(fulfillment !== undefined && { fulfillment }),
    ...(orderConditions !== undefined && { orderConditions }),
    proof: {
      scopeFingerprint: supplierCartScopeFingerprint(profileId, evidence),
      contentFingerprint
    }
  }
}

function supplierCartScopeFingerprint(
  profileId: string,
  { accountProof, cartIdentity, contextKey }: SupplierCartEvidence
): string | null {
  if (!cartIdentity || !contextKey?.includes(cartIdentity)) {
    return null
  }
  return createHash('sha256')
    .update(JSON.stringify(['pegolotti-cart-scope-v1', profileId, accountProof, cartIdentity]))
    .digest('hex')
}

export function assertSupplierCartScope(
  scope: SupplierCartScopePin,
  evidence: SupplierCartEvidence
): void {
  if (supplierCartScopeFingerprint(scope.profileId, evidence) !== scope.fingerprint) {
    throw new Error('Le panier fournisseur ou son contexte a changé. Relis le panier.')
  }
}

export class SupplierCartIntents {
  private readonly pending = new Map<string, CartIntent & { expiresAt: number }>()

  clear(): void {
    this.pending.clear()
  }

  clearSupplier(supplierId: PegolottiLiveSupplierId): void {
    for (const [id, entry] of this.pending) {
      if (entry.supplierId === supplierId) {
        this.pending.delete(id)
      }
    }
  }

  issue(intent: CartIntent): string {
    const now = Date.now()
    for (const [id, entry] of this.pending) {
      if (entry.expiresAt <= now) {
        this.pending.delete(id)
      }
    }
    if (this.pending.size >= 100) {
      throw new Error('Trop de modifications panier sont en attente.')
    }
    const id = randomUUID()
    this.pending.set(id, { ...intent, expiresAt: now + 10 * 60 * 1_000 })
    return id
  }

  consume(id: string): CartIntent {
    const intent = this.pending.get(id)
    this.pending.delete(id)
    if (!intent || intent.expiresAt <= Date.now()) {
      throw new Error('Cette modification a expiré ou a déjà été traitée.')
    }
    return intent
  }
}
