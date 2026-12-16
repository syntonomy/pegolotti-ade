import { createHash } from 'node:crypto'
import * as z from 'zod'
import { pegolottiSupplierOrderConditionsSchema } from '../../shared/pegolotti-supplier-order-conditions'
import { pegolottiCartQuantity } from '../../shared/pegolotti-cart-schema'
import { supplierOrderLineSchema } from './supplier-order-lines'
import { readReportedStockQuantity, readSupplierStockFlag } from './supplier-stock-evidence'
import {
  pegolottiCataloguePriceSchema,
  pegolottiPriceBasis,
  pegolottiPriceFulfillment,
  type PegolottiCataloguePrice
} from '../../shared/pegolotti-catalogue-prices'

export const declarativeSupplierReference = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[^\s\p{Cc}\p{Cf}]+$/u)
const caption = z.string().trim().min(1).max(240)
const optionalCaption = caption.nullish()
const money = z.number().int().safe().nullish()
const date = z.iso.date().nullable()
const portalUrl = z.string().max(2048).nullish()
const id = declarativeSupplierReference

/** Resolves against the origin serving the route; absolute addresses may name any accepted origin. */
export function declarativeSupplierProductUrl(
  origin: string,
  value?: string | null,
  accepted: readonly string[] = [origin]
): string | null {
  if (!value) {
    return null
  }
  const url = URL.parse(value, origin)
  return url &&
    accepted.includes(url.origin) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
    ? url.href
    : null
}

export function declarativeSupplierPrices(
  origin: string,
  prices?: PegolottiCataloguePrice[],
  accepted: readonly string[] = [origin]
) {
  return prices?.map((price) => ({
    ...price,
    sourceUrl: declarativeSupplierProductUrl(origin, price.sourceUrl, accepted)
  }))
}

export function declarativeSupplierFingerprint(namespace: string, sourceId: string): string {
  return createHash('sha256')
    .update(JSON.stringify([namespace, sourceId]))
    .digest('hex')
}

const product = z.object({
  id,
  name: caption,
  reference: optionalCaption,
  description: z.string().max(5000).nullish(),
  sourceUrl: portalUrl,
  imageUrl: portalUrl,
  brand: optionalCaption,
  category: optionalCaption,
  packaging: optionalCaption,
  format: optionalCaption,
  unit: optionalCaption,
  variant: optionalCaption,
  variantGroupId: id.nullish(),
  identity: z
    .object({
      tradeItemGtin: z.string().max(14).optional(),
      containedUnitGtin: z.string().max(14).optional(),
      containedUnits: z.number().int().positive().safe().optional(),
      supplierVariantId: id.optional(),
      supplierVariantQuantity: z.number().int().positive().safe().optional()
    })
    .optional(),
  amountCents: z.number().int().nonnegative().safe().nullish(),
  taxBasis: z.enum(['HT', 'TTC']).nullish(),
  vatRate: z.number().min(0).max(100).nullish(),
  priceBasis: pegolottiPriceBasis.nullish(),
  fulfillment: pegolottiPriceFulfillment.nullish(),
  prices: z.array(pegolottiCataloguePriceSchema).max(16).optional(),
  promotion: z.enum(['active', 'inactive']).nullish(),
  availability: z.enum(['available', 'unavailable', 'unknown']).optional(),
  stockEvidence: z
    .object({
      reportedQuantity: z.preprocess(readReportedStockQuantity, z.number().int().safe().nullable()),
      orderAllowed: z.preprocess(readSupplierStockFlag, z.boolean().nullable()),
      outOfStockOrderAllowed: z.preprocess(readSupplierStockFlag, z.boolean().nullable())
    })
    .nullish()
    .transform((evidence) =>
      evidence && Object.values(evidence).some((value) => value !== null) ? evidence : undefined
    ),
  minQuantity: pegolottiCartQuantity.nullish(),
  quantityStep: pegolottiCartQuantity.nullish(),
  attributes: z
    .array(z.object({ name: caption, value: z.string().max(2000) }))
    .max(60)
    .optional()
})

export const declarativeDispatchOffer = z.strictObject({
  product: product.extend({
    unit: caption,
    packaging: caption,
    availability: product.shape.availability.nullable()
  }),
  currency: z.literal('EUR'),
  priceBasis: z.literal('pack'),
  fulfillment: pegolottiPriceFulfillment.nullish(),
  purchaseModeUnconfirmed: z.literal(true).optional(),
  vatRate: z.number().min(0).max(100).nullish(),
  stockPacks: z.number().int().nonnegative().safe().nullish(),
  availableOn: date.optional(),
  deliveryOn: date.optional(),
  validThrough: date.optional()
})

export const declarativeAccount = z.object({ id, authenticated: z.boolean().optional() })
export const declarativeCatalogue = z.object({
  products: z.array(product).max(1000),
  nextCursor: z.string().min(1).max(2048).nullable(),
  incomplete: z.boolean().optional(),
  missingProducts: z.number().int().nonnegative().safe().optional()
})
export const declarativeOrders = z.object({
  orders: z
    .array(
      z.object({
        id,
        reference: caption,
        orderedOn: date,
        status: caption.nullable(),
        totalCents: z.number().int().safe().nullable(),
        sourceUrl: portalUrl,
        detailsStatus: z.enum(['available', 'unavailable']),
        lines: z.array(supplierOrderLineSchema.extend({ name: caption })).max(1000)
      })
    )
    .max(5000)
})
export const declarativeInvoices = z.object({
  invoices: z
    .array(
      z.object({
        id,
        number: caption,
        issuedOn: date,
        totalCents: z.number().int().safe().nullable()
      })
    )
    .max(10000)
})
export const declarativeCart = z.object({
  lines: z
    .array(
      z.object({
        id,
        productId: id,
        name: caption,
        quantity: pegolottiCartQuantity,
        category: optionalCaption,
        amountCents: money,
        variant: optionalCaption,
        packaging: optionalCaption,
        format: optionalCaption,
        unit: optionalCaption
      })
    )
    .max(1000),
  totalCents: money,
  totalTaxBasis: z.enum(['HT', 'TTC']).nullish(),
  fulfillment: z.enum(['delivery', 'pickup']).nullish(),
  orderConditions: pegolottiSupplierOrderConditionsSchema.optional()
})
