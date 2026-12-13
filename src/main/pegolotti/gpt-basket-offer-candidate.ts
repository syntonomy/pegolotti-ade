import type {
  PegolottiBasketIssue,
  PegolottiBasketNeed,
  PegolottiBasketReferenceEvidence
} from '../../shared/pegolotti-basket'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreProduct
} from '../../shared/pegolotti-restaurant-store'
import { matchesBasketPackQuantity } from './basket-required-reference'
import {
  isCurrentDispatchOfferUnavailable,
  readCurrentDispatchOffer
} from './gpt-basket-offer-evidence'
import {
  catalogueOrderQuantityRule,
  dispatchOfferQuantityConditionsText,
  type DispatchOfferQuantityRule
} from './dispatch-offer-quantity-rules'
import type { GptDispatchOffer } from './gpt-dispatch/engine'
import { confirmedStorePackQuantity } from '../../shared/pegolotti-store-offer-packaging'
import type { SupplierDispatchOffer } from './supplier-adapter'

type Candidate =
  | { issue: PegolottiBasketIssue; unverified: boolean }
  | {
      fact: SupplierDispatchOffer
      offer: GptDispatchOffer
      packQuantity: number
      currentPriceOnly: boolean
      quantityRule: DispatchOfferQuantityRule | null
    }

export function readBasketOfferCandidate({
  row,
  link,
  product,
  fact,
  offerId,
  previous,
  requestedPackQuantity,
  asOf,
  allowCurrentPriceOnly
}: {
  row: PegolottiBasketReferenceEvidence
  link: PegolottiStoreOfferLink
  product: PegolottiStoreProduct
  fact: SupplierDispatchOffer | null | undefined
  offerId: string
  previous: GptDispatchOffer | undefined
  requestedPackQuantity: PegolottiBasketNeed['packQuantity']
  asOf: string
  allowCurrentPriceOnly: boolean
}): Candidate {
  const reject = (
    kind: PegolottiBasketIssue['kind'],
    message: string,
    unverified = true,
    connectorLimit = false
  ): Candidate => {
    row.reason = message
    row.blocker = `${row.supplierName} · ${product.name} · ${message}`
    return {
      issue: {
        kind,
        message,
        productId: product.id,
        productName: product.name,
        supplierId: link.supplierId,
        supplierProductId: link.supplierProductId,
        ...(connectorLimit && { connectorLimit: true })
      },
      unverified
    }
  }
  if (fact && isCurrentDispatchOfferUnavailable(fact, asOf)) {
    return reject('availability', 'Indisponible selon le relevé du jour.', false)
  }
  if (!fact) {
    return link.packagingChanged || !link.offer || !link.quantityPerPack
      ? reject('reference', 'Référence ou conditionnement à confirmer.')
      : reject('offer', 'Offre du jour non confirmée.')
  }
  const packQuantity = confirmedStorePackQuantity(link, fact.product)
  if (packQuantity === null) {
    return reject('reference', 'Conditionnement à confirmer.')
  }
  const quantityRule = catalogueOrderQuantityRule(fact.product)
  if (quantityRule === 'unsupported') {
    return reject(
      'constraints',
      'Le minimum et le pas de commande de ce produit ne tombent pas sur des multiples simples. Commandez-le depuis le panier du fournisseur.',
      false
    )
  }
  if (!matchesBasketPackQuantity(requestedPackQuantity, packQuantity)) {
    return reject('constraints', 'Le conditionnement relevé diffère du format choisi.', false)
  }
  const collected = readCurrentDispatchOffer(
    offerId,
    packQuantity,
    product.unit,
    fact,
    asOf,
    allowCurrentPriceOnly
  )
  if ('missing' in collected) {
    const stock = fact.product.stockEvidence
    const backorder =
      stock?.orderAllowed &&
      stock.outOfStockOrderAllowed &&
      stock.reportedQuantity !== null &&
      stock.reportedQuantity <= 0 &&
      fact.stockPacks === null &&
      collected.cause === 'availability'
    return reject(
      collected.cause,
      backorder
        ? 'Le portail accepte les commandes hors stock. La quantité en colis disponible reste à confirmer.'
        : `À confirmer : ${collected.missing.join(', ')}.`
    )
  }
  if (
    previous &&
    (previous.packQuantity !== collected.offer.packQuantity ||
      previous.packUnit !== collected.offer.packUnit)
  ) {
    return reject(
      'reference',
      'Le conditionnement relevé est incompatible avec un autre besoin de la préparation.'
    )
  }
  if (fact.product.amountCents != null && fact.product.taxBasis) {
    row.quote = {
      amountCents: fact.product.amountCents,
      taxBasis: fact.product.taxBasis,
      packQuantity,
      unit: product.unit
    }
  }
  return {
    ...collected,
    ...(quantityRule && {
      offer: {
        ...collected.offer,
        conditionsText: dispatchOfferQuantityConditionsText(quantityRule)
      }
    }),
    fact,
    packQuantity,
    quantityRule
  }
}
