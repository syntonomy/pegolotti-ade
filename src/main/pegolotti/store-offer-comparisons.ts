import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { SupplierDatabaseRemote } from './database-worker/supplier-storage-client'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreProductDetails
} from '../../shared/pegolotti-restaurant-store'
import type { PegolottiStoreOfferComparison } from '../../shared/pegolotti-store-offer-comparison'
import { readPegolottiProductMeasurements } from '../../shared/pegolotti-product-measurements'
import {
  isCurrentDispatchOfferUnavailable,
  readCurrentDispatchOffer
} from './gpt-basket-offer-evidence'
import { dispatchObservedDay } from './gpt-basket-result'
import { collectDispatchOffers, dispatchLinkedCatalogueProducts } from './gpt-dispatch-offers'
import { confirmedStorePackQuantity } from '../../shared/pegolotti-store-offer-packaging'

import type { SupplierDispatchOffer } from './supplier-adapter'
import type { SupplierCommerce } from './supplier-commerce'
import { eligibleBasketLinks } from './basket-required-reference'

type OfferIdentity = Pick<PegolottiStoreOfferLink, 'supplierId' | 'supplierProductId'>
const comparisonSelection = pegolottiBasketReferenceSelectionSchema.omit({ profileId: true })

function offerKey({ supplierId, supplierProductId }: OfferIdentity) {
  return JSON.stringify([supplierId, supplierProductId])
}

export function confirmedStoreReferenceSelection(
  product: PegolottiStoreProductDetails['product'],
  link: PegolottiStoreOfferLink,
  fact: SupplierDispatchOffer,
  packQuantity: number,
  asOf: string
) {
  const { product: observed, stockPacks } = fact
  if (
    link.kind !== 'exact' ||
    dispatchObservedDay(observed.observedAt) !== asOf ||
    observed.availability !== 'available' ||
    typeof stockPacks !== 'number' ||
    !Number.isSafeInteger(stockPacks) ||
    stockPacks <= 0 ||
    typeof observed.amountCents !== 'number' ||
    !Number.isSafeInteger(observed.amountCents) ||
    observed.amountCents < 0 ||
    !observed.taxBasis
  ) {
    return undefined
  }
  const reference = {
    linkId: link.id,
    supplierId: link.supplierId,
    supplierProductId: link.supplierProductId,
    offerName: observed.name,
    unit: product.unit,
    quantityPerPack: packQuantity,
    variant: observed.variant ?? null
  }
  const offerRevision = createHash('sha256')
    .update(
      JSON.stringify([
        product.id,
        reference,
        asOf,
        stockPacks,
        observed.availability,
        observed.reference,
        observed.packaging,
        observed.format,
        observed.priceBasis,
        fact.fulfillment ?? observed.fulfillment,
        observed.amountCents,
        observed.taxBasis,
        observed.promotion,
        observed.variantGroupId,
        observed.minQuantity,
        observed.quantityStep,
        fact.availableOn,
        fact.deliveryOn,
        fact.validThrough,
        fact.vatRate,
        ...(fact.datedDeliveryPrice ? [fact.datedDeliveryPrice.scopeFingerprint] : [])
      ])
    )
    .digest('hex')
  return comparisonSelection.safeParse({
    kind: 'basket-draft-reference',
    productId: product.id,
    reference,
    offerRevision
  }).data
}

export function readStoreOfferComparison(
  {
    product,
    offers,
    defaultOfferLinkId
  }: Pick<PegolottiStoreProductDetails, 'product' | 'offers' | 'defaultOfferLinkId'>,
  observations: readonly SupplierDispatchOffer[],
  asOf: string
): PegolottiStoreOfferComparison {
  const facts = new Map<string, SupplierDispatchOffer | null>()
  for (const observation of observations) {
    const { supplierId, id: supplierProductId } = observation.product
    const key = offerKey({ supplierId, supplierProductId })
    facts.set(key, facts.has(key) ? null : observation)
  }
  const rows = offers.flatMap<PegolottiStoreOfferComparison['rows'][number]>((link) => {
    if (link.endedAt !== null) {
      return []
    }
    const fact = facts.get(offerKey(link))
    const observed = fact?.product ?? link.offer ?? link.offerWhenLinked
    const packQuantity = confirmedStorePackQuantity(link, observed)
    const unavailable = fact && isCurrentDispatchOfferUnavailable(fact, asOf)
    const confirmedAvailable =
      fact &&
      dispatchObservedDay(fact.product.observedAt) === asOf &&
      fact.product.availability === 'available' &&
      fact.availableOn === asOf &&
      typeof fact.stockPacks === 'number' &&
      Number.isSafeInteger(fact.stockPacks) &&
      fact.stockPacks > 0 &&
      !fact.metroPurchaseModeUnconfirmed
    const reading =
      fact && !unavailable && packQuantity !== null
        ? readCurrentDispatchOffer(link.id, packQuantity, product.unit, fact, asOf, true)
        : null
    const packPrice = reading && 'offer' in reading ? reading.offer.price : null
    const unitPrice = packPrice !== null && packQuantity !== null ? packPrice / packQuantity : null
    const selection =
      fact && packQuantity !== null
        ? confirmedStoreReferenceSelection(product, link, fact, packQuantity, asOf)
        : undefined
    let missing: string[] = []
    if (!link.offer) {
      missing = ['référence absente du catalogue']
    } else if (link.packagingChanged) {
      missing = ['conditionnement à confirmer']
    } else if (link.quantityPerPack === null) {
      missing = ['quantité par colis à confirmer']
    } else if (!fact) {
      missing = ['confirmation fournisseur']
    } else if (unavailable) {
      missing = ['disponibilité']
    } else if (packQuantity === null) {
      missing = ['conditionnement à confirmer']
    } else if (reading && 'missing' in reading) {
      missing = reading.missing
    }
    return [
      {
        id: link.id,
        kind: link.kind,
        ...(link.relationshipToDefault && { relationship: link.relationshipToDefault }),
        ...(link.id === defaultOfferLinkId && { defaultReference: true }),
        ...(link.usageComment && { usageComment: link.usageComment }),
        supplierId: link.supplierId,
        supplierProductId: link.supplierProductId,
        reference: observed.reference ?? null,
        name: observed.name,
        packaging: observed.packaging ?? null,
        format: observed.format,
        measurements: readPegolottiProductMeasurements(
          observed.attributes ?? [],
          observed.measurements
        ),
        fulfillment: fact?.fulfillment ?? observed.fulfillment,
        priceBasis: observed.priceBasis,
        prices: observed.prices,
        observedAt: observed.observedAt,
        availability: unavailable ? 'unavailable' : confirmedAvailable ? 'available' : 'unknown',
        observedAmountCents: observed.amountCents ?? null,
        taxBasis: observed.taxBasis ?? null,
        packQuantity,
        unitPrice: unitPrice !== null && Number.isFinite(unitPrice) ? unitPrice : null,
        missing,
        ...(selection && { selection })
      }
    ]
  })
  return { product, asOf, rows }
}

export async function confirmCurrentStoreReference(
  selection: PegolottiBasketReferenceSelection,
  need: PegolottiBasketNeed,
  store: Pick<RestaurantStore, 'product'>,
  commerce: Pick<SupplierCommerce, 'readDispatchOffers'>,
  isCurrent: () => boolean
): Promise<PegolottiBasketReferenceSelection['reference']> {
  const invalid = () =>
    new Error('La référence ou ses conditions ont changé. Relance la comparaison.')
  const requiredReference = selection.reference
  const candidates = (record: PegolottiStoreProductDetails | null) =>
    record?.product.unit === requiredReference.unit
      ? eligibleBasketLinks({ requiredReference }, record.offers)
      : []
  const original = isCurrent() && (await store.product(selection.productId))
  const offers = original
    ? candidates(original).flatMap((link) => (link.offer ? [link.offer] : []))
    : []
  if (offers.length !== 1) {
    throw invalid()
  }
  const observations = await collectDispatchOffers(offers, commerce, isCurrent)
  const record = isCurrent() && (await store.product(selection.productId))
  if (!record) {
    throw invalid()
  }
  const links = candidates(record)
  const asOf = dispatchObservedDay(new Date())!
  const row = readStoreOfferComparison(
    { product: record.product, offers: links },
    observations,
    asOf
  ).rows[0]
  if (
    !row?.selection ||
    row.selection.offerRevision !== selection.offerRevision ||
    (selection.dispatchRevision !== undefined && row.missing.length > 0)
  ) {
    throw invalid()
  }
  const packs = Math.ceil(need.quantity / requiredReference.quantityPerPack - 1e-10)
  const quantity = packs * requiredReference.quantityPerPack
  if (
    packs < 1 ||
    (observations[0]?.stockPacks ?? 0) < packs ||
    quantity - need.maximumQuantity > 1e-9
  ) {
    throw new Error('Vérifie le stock, le conditionnement et la quantité maximale acceptée.')
  }
  return row.selection.reference
}

export async function compareCurrentStoreOffers(
  productId: string,
  store: Pick<RestaurantStore, 'product'>,
  commerce: Pick<SupplierCommerce, 'readDispatchOffers'>,
  isCurrent: () => boolean,
  reference?: OfferIdentity
): Promise<PegolottiStoreOfferComparison> {
  const product = isCurrent() ? await store.product(productId) : null
  if (!product) {
    throw new Error('Cet article n’est plus disponible dans le magasin actif.')
  }
  const matching = (offers: PegolottiStoreOfferLink[]) =>
    reference
      ? offers.filter(
          (link) =>
            link.kind === 'exact' &&
            link.endedAt === null &&
            link.supplierId === reference.supplierId &&
            link.supplierProductId === reference.supplierProductId
        )
      : offers
  const observations = await collectDispatchOffers(
    dispatchLinkedCatalogueProducts(matching(product.offers), true),
    commerce,
    isCurrent
  )
  const current = isCurrent() ? await store.product(productId) : null
  if (!current || current.product.unit !== product.product.unit) {
    throw new Error('L’article ou le profil a changé. Relance la comparaison.')
  }
  const asOf = dispatchObservedDay(new Date())!
  return readStoreOfferComparison(
    { ...current, offers: matching(current.offers) },
    observations,
    asOf
  )
}
import { createHash } from 'node:crypto'
import type { PegolottiBasketNeed } from '../../shared/pegolotti-basket'
import {
  pegolottiBasketReferenceSelectionSchema,
  type PegolottiBasketReferenceSelection
} from '../../shared/pegolotti-basket-draft-edit'

type RestaurantStore = AwaitableDatabaseMethods<SupplierDatabaseRemote<'restaurantStore'>>
