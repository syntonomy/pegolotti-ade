import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCartChange,
  PegolottiCatalogueCartQuantity,
  PegolottiPreparedCartChange,
  PegolottiSupplierCart,
  PegolottiSupplierCheckoutInput
} from '../../shared/pegolotti-catalogue'
import { openVerifiedSupplierCheckout, withSupplierCartOperation } from './supplier-cart-operations'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import {
  assertSupplierCartChangeQuantity,
  readSupplierCartChangeProduct
} from './supplier-cart-quantity'

import type { SupplierAdapter } from './supplier-adapter'
import type { PegolottiLogReporter } from './pegolotti-logs'
import {
  readSupplierCartChangeEvidence,
  writeSupplierCartChange
} from './supplier-cart-change-write'
import {
  catalogueCartLine,
  hasCatalogueCartIdentity,
  projectCatalogueCart,
  type SupplierCatalogueProducts
} from './supplier-catalogue-cart'
import {
  assertPegolottiCartContext,
  assertPegolottiCartQuantity,
  describePegolottiCartChange,
  pegolottiCartProductIdentity,
  pinPegolottiCartChange,
  type PegolottiCartExpectation
} from './supplier-cart-expectation'
import {
  assertSupplierCartAdapter,
  assertSupplierCartScope,
  readSupplierCartEvidence,
  SupplierCartIntents,
  type SupplierCartAuthorization,
  type SupplierCartEvidence,
  type SupplierCartScopePin
} from './supplier-cart-intents'
import { withStoredSupplierPortalWait, type SupplierPortalWaitStore } from './supplier-portal-pass'

export class SupplierCarts {
  private readonly changing = new Set<PegolottiLiveSupplierId>()
  private readonly intents = new SupplierCartIntents()

  constructor(
    private readonly products: Pick<SupplierCatalogueProducts, 'product'>,
    private readonly adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
    private readonly account: (supplier: SupplierAdapter) => Promise<string>,
    private readonly portalWaits?: (supplierId: PegolottiLiveSupplierId) => SupplierPortalWaitStore,
    private readonly report?: PegolottiLogReporter,
    private readonly collectionRunning?: (supplierId: PegolottiLiveSupplierId) => boolean
  ) {}

  readonly isChanging = (id: PegolottiLiveSupplierId): boolean => this.changing.has(id)

  readonly clearIntents = (): void => this.intents.clear()

  readonly clearSupplierIntents = (id: PegolottiLiveSupplierId): void =>
    this.intents.clearSupplier(id)

  readonly readCart = async (id: PegolottiLiveSupplierId) => (await this.readCartEvidence(id)).cart

  readonly readCartEvidence = (
    id: PegolottiLiveSupplierId,
    add?: Parameters<typeof readSupplierCartEvidence>[3]
  ) =>
    withStoredSupplierPortalWait(this.portalWaits?.(id), () =>
      readSupplierCartEvidence(id, this.adapter, this.account, add, this.report)
    )

  private projectCatalogueCart(profileId: string, evidence: SupplierCartEvidence) {
    return projectCatalogueCart(
      profileId,
      evidence,
      this.products,
      Boolean(this.adapter(evidence.cart.supplierId).openCheckout)
    )
  }

  readonly readCatalogueCart = async (supplierId: PegolottiLiveSupplierId, profileId: string) =>
    this.projectCatalogueCart(profileId, await this.readCartEvidence(supplierId))

  readonly openCheckout = (
    input: PegolottiSupplierCheckoutInput,
    assertActiveProfile: () => void
  ) =>
    this.withCartWrite(input.supplierId, () => {
      // A collection saving its orders meanwhile could keep the checked-out cart as a draft.
      if (this.collectionRunning?.(input.supplierId)) {
        throw new Error('Une collecte de ce fournisseur est déjà en cours.')
      }
      return openVerifiedSupplierCheckout(
        input,
        this.adapter,
        this.account,
        assertActiveProfile,
        this.report
      )
    })

  readonly setCatalogueCartQuantity = (
    supplierId: PegolottiLiveSupplierId,
    target: PegolottiCatalogueCartQuantity,
    profileId: string,
    assertActiveProfile: () => void
  ): Promise<PegolottiSupplierCart> =>
    this.withCartWrite(supplierId, async () => {
      const supplier = this.adapter(supplierId)
      const evidence = await this.readCartEvidence(supplierId)
      assertActiveProfile()
      if (target.scopeFingerprint) {
        assertSupplierCartScope({ profileId, fingerprint: target.scopeFingerprint }, evidence)
      }
      const { cart } = evidence
      const line = catalogueCartLine(cart, target)
      const { quantity } = target
      if ((line?.quantity ?? 0) === quantity) {
        return this.projectCatalogueCart(profileId, evidence)
      }
      const productId = target.productId ?? line?.productId
      if (!productId) {
        throw new Error('Cette ligne n’est plus dans le panier fournisseur.')
      }
      const product =
        line && !hasCatalogueCartIdentity(line)
          ? null
          : await this.products.product(supplierId, productId)
      if (quantity > 0 && product && !isPegolottiCatalogueQuantityValid(quantity, product)) {
        throw new Error('Cette quantité ne respecte pas le conditionnement du fournisseur.')
      }
      let change: PegolottiCartChange
      if (line) {
        change =
          quantity === 0
            ? { kind: 'remove', lineId: line.id }
            : { kind: 'set-quantity', lineId: line.id, quantity }
      } else {
        if (!product || product.availability === 'unavailable') {
          throw new Error('Cette référence est indisponible dans le catalogue du fournisseur.')
        }
        change = { kind: 'add', productId, quantity }
      }

      const expected = pinPegolottiCartChange(cart, change, line, evidence.contextKey)
      if (target.productId !== undefined && expected.selectedLine) {
        expected.selectedLine.by = 'product'
      }
      if (change.kind === 'add' && product && supplier.cart?.readWithContext) {
        const offer = await this.readCartEvidence(supplierId, {
          product,
          quantity
        })
        if (offer.accountProof !== evidence.accountProof) {
          throw new Error('Le compte ou le contexte du panier a changé. Relis le panier.')
        }
        assertPegolottiCartQuantity(offer.cart, expected)
        expected.fulfillment = offer.fulfillment?.value
      }

      assertSupplierCartAdapter(this.adapter(supplierId) === supplier)
      const result = await this.writeCartChange(supplierId, change, expected, assertActiveProfile, {
        adapter: supplier.cart,
        accountProof: evidence.accountProof,
        productIdentity: change.kind === 'add' ? pegolottiCartProductIdentity(product) : null
      })
      assertActiveProfile()
      assertSupplierCartAdapter(this.adapter(supplierId) === supplier)
      if (
        result.supplierId !== supplierId ||
        (catalogueCartLine(result, target)?.quantity ?? 0) !== quantity
      ) {
        throw new Error('Le portail n’a pas confirmé la quantité demandée. Relis le panier.')
      }
      const confirmed = await readSupplierCartChangeEvidence(profileId, evidence, result, {
        adapter: this.adapter,
        account: this.account,
        report: this.report
      })
      assertActiveProfile()
      return this.projectCatalogueCart(profileId, confirmed)
    })

  async prepareCartChange(
    supplierId: PegolottiLiveSupplierId,
    change: PegolottiCartChange,
    expected?: PegolottiCartExpectation,
    scope?: SupplierCartScopePin
  ): Promise<PegolottiPreparedCartChange> {
    const supplier = this.adapter(supplierId)
    const readProduct = this.products.product.bind(this.products, supplierId)
    const cart = supplier.cart
    if (!cart || (change.kind === 'set-variant' && !cart.canChangeVariant)) {
      throw new Error('Cette action panier est indisponible pour ce fournisseur.')
    }
    const product = await readSupplierCartChangeProduct(change, readProduct)
    const add =
      change.kind === 'add' && product ? { product, quantity: change.quantity } : undefined
    const evidence = await this.readCartEvidence(supplierId, add)
    const current = evidence.cart
    await assertSupplierCartChangeQuantity(current, change, readProduct)
    if (scope) {
      assertSupplierCartScope(scope, evidence)
    }
    const { label, line } = describePegolottiCartChange(change, product, current, expected)
    const pin = expected ?? pinPegolottiCartChange(current, change, line, evidence.contextKey)
    if (evidence.contextKey) {
      assertPegolottiCartContext(evidence.contextKey, pin)
    }
    const fulfillment = evidence.fulfillment
    if (pin.accountProof !== undefined && pin.accountProof !== evidence.accountProof) {
      throw new Error('Le contexte du panier a changé depuis le devis. Relis l’offre.')
    }
    if (add && pin.fulfillment !== undefined && pin.fulfillment !== fulfillment?.value) {
      throw new Error('Le mode de retrait ou de livraison a changé depuis le devis. Relis l’offre.')
    }
    const authorized =
      expected === undefined ||
      scope !== undefined ||
      fulfillment !== undefined ||
      pin.accountProof !== undefined
    assertSupplierCartAdapter(this.adapter(supplierId) === supplier)
    const intentId = this.intents.issue({
      supplierId,
      change,
      line,
      expected: {
        ...pin,
        contextKey:
          (scope || fulfillment || pin.accountProof !== undefined) && pin.contextKey === undefined
            ? evidence.contextKey
            : pin.contextKey,
        fulfillment: pin.fulfillment ?? fulfillment?.value
      },
      authorization: authorized
        ? {
            adapter: cart,
            accountProof: evidence.accountProof,
            productIdentity: pegolottiCartProductIdentity(product),
            scope
          }
        : undefined
    })
    return {
      intentId,
      label: [label, authorized ? evidence.establishment : undefined, fulfillment?.label]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 400)
    }
  }

  async confirmCartChange(intentId: string, beforeWrite?: () => void | Promise<void>) {
    const intent = this.intents.consume(intentId)
    const supplier = this.adapter(intent.supplierId)
    const authorization = intent.authorization
    if (authorization) {
      assertSupplierCartAdapter(supplier.cart === authorization.adapter)
      const current = await this.readCartEvidence(intent.supplierId)
      if (authorization.scope) {
        assertSupplierCartScope(authorization.scope, current)
      }
      if (current.accountProof !== authorization.accountProof) {
        throw new Error('Le compte ou le contexte du panier a changé. Relis le panier.')
      }
      assertPegolottiCartQuantity(current.cart, intent.expected)
    } else if (intent.line) {
      const current = await this.readCart(intent.supplierId)
      const line = current.lines.find(({ id }) => id === intent.line?.id)
      if (line?.productId !== intent.line.productId || line?.quantity !== intent.line.quantity) {
        throw new Error('Le panier a changé depuis la proposition. Consultez son état actuel.')
      }
    }
    assertSupplierCartAdapter(this.adapter(intent.supplierId) === supplier)
    return this.withCartWrite(intent.supplierId, () =>
      this.writeCartChange(
        intent.supplierId,
        intent.change,
        intent.expected,
        beforeWrite,
        authorization
      )
    )
  }

  private withCartWrite<T>(supplierId: PegolottiLiveSupplierId, action: () => Promise<T>) {
    return withSupplierCartOperation(supplierId, this.changing, () =>
      withStoredSupplierPortalWait(this.portalWaits?.(supplierId), action)
    )
  }

  private writeCartChange(
    supplierId: PegolottiLiveSupplierId,
    change: PegolottiCartChange,
    expected?: PegolottiCartExpectation,
    beforeWrite?: () => void | Promise<void>,
    authorization?: SupplierCartAuthorization
  ): Promise<PegolottiSupplierCart> {
    return writeSupplierCartChange(
      supplierId,
      change,
      {
        products: this.products,
        adapter: this.adapter,
        account: this.account,
        report: this.report
      },
      expected,
      beforeWrite,
      authorization
    )
  }
}
