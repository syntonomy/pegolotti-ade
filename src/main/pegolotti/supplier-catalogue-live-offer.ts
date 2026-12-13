import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiCatalogueLiveOffer } from '../../shared/pegolotti-catalogue-live-offer'
import {
  SupplierLoginRequired,
  type SupplierAdapter,
  type SupplierDispatchOffer
} from './supplier-adapter'
import { SupplierPortalHttpError } from './supplier-failure-log'
import { readPegolottiProductMeasurements } from '../../shared/pegolotti-product-measurements'

export function isSupplierDispatchObservationForProduct(
  previous: PegolottiCatalogueProduct,
  observed: PegolottiCatalogueProduct
): boolean {
  const date = Date.parse(observed.observedAt)
  return (
    observed.id === previous.id &&
    observed.supplierId === previous.supplierId &&
    observed.sourceUrl === previous.sourceUrl &&
    Number.isFinite(date) &&
    date <= Date.now() &&
    !(date < Date.parse(previous.observedAt))
  )
}

function finiteQuantity(value: number | null | undefined, minimum: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum ? value : null
}

function verifiedDate(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return null
  }
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null
}

function projectLiveOffer(offer: SupplierDispatchOffer): PegolottiCatalogueLiveOffer {
  const { product } = offer
  const stockPacks = finiteQuantity(offer.stockPacks, 0)
  return {
    status: 'verified',
    observedAt: product.observedAt,
    amountCents: finiteQuantity(product.amountCents, 0),
    taxBasis: product.taxBasis ?? null,
    availability:
      product.availability === 'unavailable' || stockPacks === 0
        ? 'unavailable'
        : product.availability === 'available' && stockPacks !== null
          ? 'available'
          : 'unknown',
    stockPacks,
    ...(product.stockEvidence && { stockEvidence: product.stockEvidence }),
    packaging: product.packaging ?? null,
    format: product.format,
    measurements: readPegolottiProductMeasurements(product.attributes ?? [], product.measurements),
    prices: product.prices,
    priceBasis: product.priceBasis,
    vatRate: offer.vatRate,
    minQuantity: finiteQuantity(product.minQuantity, 1),
    quantityStep: finiteQuantity(product.quantityStep, 1),
    fulfillment: offer.fulfillment ?? product.fulfillment ?? null,
    ...(offer.metroPurchaseModeUnconfirmed && { metroPurchaseModeUnconfirmed: true }),
    deliveryOn: verifiedDate(offer.deliveryOn),
    validThrough: verifiedDate(offer.validThrough)
  }
}

export async function checkSupplierCatalogueLiveOffer({
  currentAdapter,
  readProduct,
  boundAccount,
  verifyAccount,
  isActive,
  onVerified
}: {
  currentAdapter: () => SupplierAdapter
  readProduct: () => PegolottiCatalogueProduct | null | Promise<PegolottiCatalogueProduct | null>
  boundAccount: () => string | undefined | Promise<string | undefined>
  verifyAccount: (adapter: SupplierAdapter) => Promise<string>
  isActive: () => boolean | Promise<boolean>
  onVerified?: (product: PegolottiCatalogueProduct, accountKey: string) => void | Promise<void>
}): Promise<PegolottiCatalogueLiveOffer> {
  if (!(await isActive())) {
    return { status: 'changed' }
  }
  const adapter = currentAdapter()
  const previous = await readProduct()
  if (
    !previous ||
    previous.supplierId !== adapter.id ||
    !adapter.readDispatchOffer ||
    adapter.connectorArchived
  ) {
    return { status: 'unavailable' }
  }
  const attached = await boundAccount()
  if (!attached) {
    return { status: 'needs-login' }
  }
  const revision = JSON.stringify(previous)
  const isCurrent = async () =>
    (await isActive()) &&
    currentAdapter() === adapter &&
    (await boundAccount()) === attached &&
    JSON.stringify(await readProduct()) === revision
  try {
    if ((await verifyAccount(adapter)) !== attached || !(await isCurrent())) {
      return { status: 'changed' }
    }
    const observed = await adapter.readDispatchOffer(attached, previous)
    if (!(await isCurrent())) {
      return { status: 'changed' }
    }
    if (!isSupplierDispatchObservationForProduct(previous, observed.product)) {
      return { status: 'not-verified' }
    }
    await onVerified?.(observed.product, attached)
    return projectLiveOffer(observed)
  } catch (error) {
    if (!(await isCurrent())) {
      return { status: 'changed' }
    }
    if (error instanceof SupplierLoginRequired) {
      return { status: 'needs-login' }
    }
    return {
      status:
        error instanceof SupplierPortalHttpError && error.status === 429
          ? 'rate-limited'
          : 'not-verified'
    }
  }
}
