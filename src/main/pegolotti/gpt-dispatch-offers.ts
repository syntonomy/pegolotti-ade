import type {
  SupplierStorageClient,
  SupplierDatabaseRemote
} from './database-worker/supplier-storage-client'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketInput, PegolottiBasketLine } from '../../shared/pegolotti-basket'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import { eligibleBasketLinks } from './basket-required-reference'
import { dispatchLineMatchesOfferPrice, sameDispatchOfferPrice } from './gpt-basket-offer-price'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'
import { resolveSupplierStockEvidence } from './supplier-stock-evidence'
import {
  PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY,
  pegolottiPublishedStockQuantity,
  type PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'
import {
  pegolottiPriceFulfillment,
  type PegolottiBasketPreferences,
  type PegolottiOrderFulfillments
} from '../../shared/pegolotti-basket-preferences'
import {
  catalogueProductAtFulfillment,
  dispatchOfferAtFulfillment,
  type BasketPriceFulfillmentChoice
} from './basket-price-fulfillment'

import type { SupplierAdapter, SupplierDispatchOffer } from './supplier-adapter'

import type { SupplierCommerce } from './supplier-commerce'

type DispatchOfferSources = {
  commerce: Pick<SupplierCommerce, 'product'>
  store: Pick<RestaurantStore, 'product'>
  confirmedOffers?: readonly SupplierDispatchOffer[]
}

function quantityMicros(value: number): number | null {
  const micros = Math.round(value * 1_000_000)
  return Number.isSafeInteger(micros) &&
    micros > 0 &&
    Math.abs(value - micros / 1_000_000) < 0.000_000_1
    ? micros
    : null
}

export function confirmedDispatchOffer(
  confirmedOffers: readonly SupplierDispatchOffer[] | undefined,
  { supplierId, supplierProductId }: Pick<PegolottiBasketLine, 'supplierId' | 'supplierProductId'>
): SupplierDispatchOffer | undefined {
  return confirmedOffers?.find(
    ({ product }) => product.supplierId === supplierId && product.id === supplierProductId
  )
}

export async function verifiedCartDispatchOffer(
  { commerce, store, confirmedOffers }: DispatchOfferSources,
  line: PegolottiBasketLine,
  asOf: string
): Promise<PegolottiCatalogueProduct | null> {
  const confirmed = confirmedDispatchOffer(confirmedOffers, line)
  const read = await commerce.product(line.supplierId, line.supplierProductId)
  const offer = read && catalogueProductAtFulfillment(read, confirmed?.priceFulfillment)
  const product = await store.product(line.productId)
  const links = product?.offers.filter(
    ({ supplierId, supplierProductId }) =>
      supplierId === line.supplierId && supplierProductId === line.supplierProductId
  )
  const [link] = links ?? []
  if (
    !offer ||
    product?.product.unit !== line.unit ||
    links?.length !== 1 ||
    !link ||
    (line.storeOfferLinkId !== undefined && line.storeOfferLinkId !== link.id) ||
    link.packagingChanged ||
    !link.quantityPerPack ||
    offer.availability !== 'available' ||
    (offer.taxBasis === 'TTC' &&
      (!confirmed ||
        confirmed.product.availability !== 'available' ||
        offer.observedAt !== confirmed.product.observedAt ||
        !sameDispatchOfferPrice(offer, confirmed.product))) ||
    !dispatchLineMatchesOfferPrice(line, offer, confirmed?.vatRate) ||
    !Number.isFinite(Date.parse(offer.observedAt)) ||
    gptDispatchCivilDate(new Date(offer.observedAt)) !== asOf ||
    !isPegolottiCatalogueQuantityValid(line.packs, offer) ||
    quantityMicros(link.quantityPerPack * line.packs) !== quantityMicros(line.quantity) ||
    quantityMicros(line.quantity) === null
  ) {
    return null
  }
  return offer
}

export async function readSupplierDispatchOffers(
  adapter: SupplierAdapter,
  candidates: readonly PegolottiCatalogueProduct[],
  resolveAccount: () => Promise<string>,
  catalogue: Pick<SupplierCatalogueProducts, 'recordDispatchObservation'>,
  isActive: () => boolean | Promise<boolean>
): Promise<SupplierDispatchOffer[]> {
  if (!adapter.readDispatchOffer || !(await isActive())) {
    return []
  }
  const account = await resolveAccount()
  const observations: SupplierDispatchOffer[] = []
  for (const candidate of candidates) {
    if (!(await isActive())) {
      break
    }
    try {
      const observation = await adapter.readDispatchOffer(account, candidate)
      const product =
        (await isActive()) &&
        (await catalogue.recordDispatchObservation(candidate, observation.product, account))
      if (product) {
        observations.push({ ...observation, product })
      }
    } catch {
      // A reference with a failed live read is absent from the evidence set.
    }
  }
  return observations
}

export async function dispatchCatalogueProducts(
  input: PegolottiBasketInput,
  store: Pick<RestaurantStore, 'product'>
): Promise<PegolottiCatalogueProduct[]> {
  return (
    await Promise.all(
      input.needs.map(async (need) => {
        const record = await store.product(need.productId)
        if (
          !record ||
          (need.requiredReference && need.requiredReference.unit !== record.product.unit)
        ) {
          return []
        }
        return dispatchLinkedCatalogueProducts(eligibleBasketLinks(need, record.offers), true)
      })
    )
  ).flat()
}

export function dispatchLinkedCatalogueProducts(
  links: readonly PegolottiStoreOfferLink[],
  acceptAlternatives?: boolean
): PegolottiCatalogueProduct[] {
  return links.flatMap((link) =>
    link.offer &&
    !link.packagingChanged &&
    link.quantityPerPack &&
    (link.kind === 'exact' || acceptAlternatives)
      ? [link.offer]
      : []
  )
}

type BasketOfferScope = { asOf?: string; fulfillment?: BasketPriceFulfillmentChoice }

export function basketCatalogueOfferScope(
  preferences: Pick<PegolottiBasketPreferences, 'offerPrices' | 'fulfillments'>,
  now: Date,
  order?: PegolottiOrderFulfillments
): BasketOfferScope {
  return {
    ...(preferences.offerPrices === 'same-day-catalogue' && { asOf: gptDispatchCivilDate(now) }),
    fulfillment: ({ supplierId }) => pegolottiPriceFulfillment(preferences, supplierId, order)
  }
}

/** The catalogue collected today stands for the day's offer; its price is rechecked in the cart. */
export function sameDayCatalogueDispatchOffer(
  product: PegolottiCatalogueProduct,
  asOf: string
): SupplierDispatchOffer | null {
  const observed = Date.parse(product.observedAt)
  if (!Number.isFinite(observed) || gptDispatchCivilDate(new Date(observed)) !== asOf) {
    return null
  }
  const evidence = product.stockEvidence
  const reported = pegolottiPublishedStockQuantity(evidence?.reportedQuantity)
  const counted = evidence?.orderAllowed === true && reported !== null && reported > 0
  const stock = resolveSupplierStockEvidence(
    evidence,
    product.availability ?? 'unknown',
    counted ? reported : null
  )
  // A portal that takes orders without stock sells the listing; its cart settles the delivery.
  const backorder =
    evidence?.orderAllowed === true &&
    evidence.outOfStockOrderAllowed === true &&
    product.availability !== 'unavailable' &&
    evidence.reportedQuantity != null &&
    evidence.reportedQuantity <= 0
  const available = stock.availability === 'available' || backorder
  return {
    product: backorder ? { ...product, availability: 'available' } : product,
    vatRate: product.vatRate ?? null,
    // A listing that only says "available" bounds nothing; the supplier's cart checks the stock.
    stockPacks:
      available && stock.stockPacks === null
        ? PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY
        : stock.stockPacks,
    fulfillment: product.fulfillment ?? null,
    availableOn: available ? asOf : null,
    deliveryOn: null,
    validThrough: null,
    catalogueReading: true
  }
}

export async function collectDispatchOffers(
  candidates: readonly PegolottiCatalogueProduct[],
  commerce: Pick<SupplierCommerce, 'readDispatchOffers'>,
  isActive: () => boolean | Promise<boolean>,
  scope: BasketOfferScope = {}
): Promise<SupplierDispatchOffer[]> {
  const groups = new Map<PegolottiLiveSupplierId, Map<string, PegolottiCatalogueProduct>>()
  for (const product of candidates) {
    const products = groups.get(product.supplierId) ?? new Map()
    products.set(product.id, product)
    groups.set(product.supplierId, products)
  }
  const reads = await Promise.allSettled(
    [...groups].map(([supplier, products]) =>
      commerce.readDispatchOffers(supplier, [...products.values()], isActive)
    )
  )
  const live = reads.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
  const { asOf, fulfillment } = scope
  const read = new Set(live.map(({ product }) => JSON.stringify([product.supplierId, product.id])))
  const catalogue = [...groups.values()].flatMap((products) =>
    [...products.values()].flatMap((product) => {
      const offer =
        asOf === undefined || read.has(JSON.stringify([product.supplierId, product.id]))
          ? null
          : sameDayCatalogueDispatchOffer(product, asOf)
      return offer ? [offer] : []
    })
  )
  return [...live, ...catalogue].map((offer) => dispatchOfferAtFulfillment(offer, fulfillment))
}

export function allDispatchLinesAvailable(
  lines: readonly PegolottiBasketLine[],
  observations: readonly SupplierDispatchOffer[],
  quoted: readonly SupplierDispatchOffer[]
): boolean {
  const ordered = new Map<SupplierDispatchOffer, number>()
  for (const line of lines) {
    const source = confirmedDispatchOffer(observations, line)
    const previous = confirmedDispatchOffer(quoted, line)
    if (
      !source ||
      source.product.availability !== 'available' ||
      !previous ||
      source.vatRate !== previous.vatRate ||
      source.availableOn !== previous.availableOn ||
      source.deliveryOn !== previous.deliveryOn ||
      source.validThrough !== previous.validThrough ||
      (source.fulfillment ?? null) !== (previous.fulfillment ?? null) ||
      source.cartContext?.accountProof !== previous.cartContext?.accountProof ||
      source.cartContext?.fulfillment !== previous.cartContext?.fulfillment ||
      source.datedDeliveryPrice?.date !== previous.datedDeliveryPrice?.date ||
      source.datedDeliveryPrice?.scopeFingerprint !==
        previous.datedDeliveryPrice?.scopeFingerprint ||
      source.product.promotion !== previous.product.promotion ||
      !sameDispatchOfferPrice(source.product, previous.product) ||
      !dispatchLineMatchesOfferPrice(line, source.product, source.vatRate)
    ) {
      return false
    }
    ordered.set(source, (ordered.get(source) ?? 0) + line.packs)
  }
  return [...ordered].every(
    ([{ product, stockPacks }, packs]) =>
      stockPacks !== null &&
      stockPacks >= packs &&
      isPegolottiCatalogueQuantityValid(packs, product)
  )
}

type SupplierCatalogueProducts = AwaitableDatabaseMethods<
  SupplierStorageClient['catalogueProducts']
>
type RestaurantStore = AwaitableDatabaseMethods<SupplierDatabaseRemote<'restaurantStore'>>
