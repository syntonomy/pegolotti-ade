import type {
  PegolottiBasketIssue,
  PegolottiBasketNeed,
  PegolottiBasketReferenceBlocker,
  PegolottiBasketReferenceEvidence
} from '../../shared/pegolotti-basket'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreProduct
} from '../../shared/pegolotti-restaurant-store'
import { matchesBasketPackQuantity } from './basket-required-reference'
import { missingReadingBlocker, storeLinkBlocker } from './gpt-basket-reference-blocker'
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
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'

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
  allowCurrentPriceOnly,
  catalogueReadings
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
  catalogueReadings: boolean
}): Candidate {
  const reject = (
    kind: PegolottiBasketIssue['kind'],
    message: string,
    unverified = true,
    connectorLimit = false,
    cause?: PegolottiBasketReferenceBlocker
  ): Candidate => {
    const offer = cause === 'pack-unknown' || cause === 'packaging-changed' ? link.offer : null
    const supplierText = [offer?.packaging, offer?.format].filter(Boolean).join(' · ')
    const suggestedQuantity = offer && catalogueStorePackQuantity(offer, product.unit)
    row.reason = message
    row.blocker = `${row.supplierName} · ${product.name} · ${message}`
    return {
      issue: {
        kind,
        message,
        productId: product.id,
        productName: product.name,
        supplierId: link.supplierId,
        supplierName: row.supplierName,
        supplierProductId: link.supplierProductId,
        offerName: row.offerName,
        ...(cause && { cause }),
        ...(offer && {
          packaging: {
            ...(supplierText && { supplierText }),
            ...(suggestedQuantity && { suggestedQuantity })
          }
        }),
        ...(connectorLimit && { connectorLimit: true })
      },
      unverified
    }
  }
  if (fact && isCurrentDispatchOfferUnavailable(fact, asOf)) {
    return reject('availability', 'Indisponible selon le relevé du jour.', false)
  }
  const blocker =
    storeLinkBlocker(link) ?? (fact ? null : missingReadingBlocker(link, asOf, catalogueReadings))
  if (blocker || !fact) {
    const { kind, message, cause } = blocker ?? missingReadingBlocker(link, asOf, catalogueReadings)
    return reject(kind, message, true, false, cause)
  }
  const packQuantity = confirmedStorePackQuantity(link, fact.product)
  if (packQuantity === null) {
    return reject(
      'reference',
      'Le conditionnement relevé aujourd’hui diffère de celui confirmé : vérifiez-le dans Mon magasin.',
      true,
      false,
      'packaging-changed'
    )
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
