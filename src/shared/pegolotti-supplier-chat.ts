import * as z from 'zod'
import {
  pegolottiRecipeCard,
  pegolottiRecipeFilePickerCard,
  pegolottiRecipeImportCard
} from './pegolotti-recipe-chat'
import {
  pegolottiRestaurantMenuImportCard,
  pegolottiRestaurantMenuSourceCard
} from './pegolotti-restaurant-menu'
import {
  consistentDispatch,
  nativeDelegation,
  readNativeDelegation
} from './pegolotti-native-delegation-result'
import { comparablePegolottiPrices } from './pegolotti'
import { pegolottiLiveSupplierIdSchema as supplierId } from './pegolotti-supplier-id-schema'
import {
  pegolottiInvoiceReviewRequestSchema,
  pegolottiInvoiceReviewSchema
} from './pegolotti-invoice-review'
import { pegolottiInvoiceRelationProposalSchema } from './pegolotti-invoice-relations'
import { pegolottiInvoiceListCardSchema } from './pegolotti-invoice-list'
import { pegolottiInvoiceQueueCardSchema } from './pegolotti-invoice-queue-card'
import { invoiceChatImportCandidateSchema } from './pegolotti-invoice-chat-import'
import { pegolottiBasketReceiptCardSchema } from './pegolotti-basket-receipt'
import { pegolottiBasketDraftChangeSchema } from './pegolotti-basket-draft-edit'
import { pegolottiPurchasingAccessCardSchema } from './pegolotti-purchasing-access'
import { pegolottiCatalogueProductCardSchema } from './pegolotti-catalogue-search'
import { pegolottiStoreProductCardSchema } from './pegolotti-store-product-card'
import { pegolottiTreasuryBudgetProposal } from './pegolotti-treasury-budget'
import { commercialContractImportCard } from './pegolotti-declared-commercial-conditions'
import { pegolottiPromotionRunCardSchema } from './pegolotti-promotion-run-card'
import { pegolottiConnectorRequestCardSchema } from './pegolotti-connector-request-card'
import {
  pegolottiOrderDocumentId,
  pegolottiOrderSummarySchema as orderSummary
} from './pegolotti-order-chat'
import { pegolottiStockCorrectionProposal, pegolottiStockItem } from './pegolotti-stock-chat'
import { pegolottiConnectorLifecycleChatCardSchema } from './pegolotti-connector-lifecycle-chat'
import { pegolottiSignedInstallChatCardSchema } from './pegolotti-signed-install-chat'
import {
  pegolottiAssistantViewFiltersSchema,
  pegolottiAssistantViewResultSchema
} from './pegolotti-assistant-view'

export { pegolottiOrderChatInvoiceLimit } from './pegolotti-order-chat'
export const PEGOLOTTI_MCP_NAME = 'pegolotti_ade'
export const PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL = 'confier_suivi_factures'
export const PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL = 'confier_suivi_commandes'
export const PEGOLOTTI_DELEGATE_PURCHASING_TOOL = 'deleguer_preparation_achats'
export const PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL = 'confier_suivi_stock'

const recordCount = z.number().int().nonnegative()
const supplierName = z.string().trim().min(1).max(80)
const invoiceDelegation = nativeDelegation
  .extend({
    kind: z.literal('invoice-delegation'),
    profileId: z.string().min(1).max(128).optional(),
    supplierId,
    supplierName: supplierName.optional()
  })
  .refine(consistentDispatch)
const purchasingDelegation = nativeDelegation
  .extend({
    kind: z.literal('basket-delegation'),
    profileId: z.string().min(1).max(128),
    draftRevision: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .refine(consistentDispatch)
const supplierDelegation = nativeDelegation.extend({
  profileId: z.string().min(1).max(128),
  supplierId,
  supplierName
})
const orderDelegation = supplierDelegation
  .extend({
    kind: z.literal('order-delegation'),
    orderId: pegolottiOrderDocumentId.optional()
  })
  .refine(consistentDispatch)
const catalogueDelegation = supplierDelegation
  .extend({ kind: z.literal('catalogue-delegation') })
  .refine(consistentDispatch)
const stockDelegation = nativeDelegation
  .extend({
    kind: z.literal('stock-delegation'),
    profileId: z.string().min(1).max(128),
    productId: z.uuid(),
    productName: z.string().min(1).max(150)
  })
  .refine(consistentDispatch)
const price = z.object({
  supplierId,
  reference: z.string().min(1).max(120),
  name: z.string().min(1).max(500),
  unit: z.string().max(250),
  currency: z.literal('EUR'),
  amountCents: z.number().int(),
  previousAmountCents: z.number().int().nullable(),
  observedAt: z.iso.datetime({ offset: true }),
  taxBasis: z.enum(['HT', 'TTC']).nullish(),
  variant: z.string().max(500).nullish(),
  packaging: z.string().max(500).nullish(),
  promotion: z.enum(['active', 'inactive']).nullish(),
  category: z.string().max(500).nullish()
})
const priceObservation = price.omit({ previousAmountCents: true }).extend({
  revision: z.int().nonnegative()
})
const priceHistory = z.object({
  kind: z.literal('price-history'),
  supplierId,
  supplierName,
  current: priceObservation,
  previous: priceObservation.nullable(),
  incompatible: z.boolean()
})
const priceDocument = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(512),
  date: z.iso.date(),
  line: z.int().positive(),
  quantity: z.number().positive(),
  totalCents: z.int(),
  page: z.int().positive().optional(),
  billingUnit: z.string().max(250).optional(),
  printedPackQuantity: z.string().max(250).optional()
})
const documentPriceHistory = z.object({
  kind: z.literal('document-price-history'),
  source: z.enum(['order', 'invoice']),
  supplierId,
  supplierName,
  reference: z.string().min(1).max(512).nullable(),
  name: z.string().min(1).max(512),
  unit: z.string().min(1).max(250),
  taxBasis: z.enum(['HT', 'TTC']).nullable(),
  packaging: z.string().max(250).nullable(),
  amountMicros: z.int().nonnegative(),
  previousAmountMicros: z.int().nonnegative(),
  document: priceDocument,
  previousDocument: priceDocument
})

const supplierChatResults = z
  .discriminatedUnion('kind', [
    invoiceDelegation,
    priceHistory,
    documentPriceHistory,
    z.object({
      kind: z.literal('connection'),
      supplierId: supplierId.optional(),
      supplierName,
      connectionStatus: z.enum([
        'needs_login',
        'awaiting_login',
        'checking',
        'connected',
        'failed'
      ]),
      lastSyncedAt: z.iso.datetime({ offset: true }).nullable()
    }),
    pegolottiInvoiceListCardSchema,
    z.object({
      kind: z.literal('prices'),
      supplierId: supplierId.optional(),
      supplierName: supplierName.optional(),
      total: recordCount,
      filters: pegolottiAssistantViewFiltersSchema.pick({ query: true }).optional(),
      prices: z.array(price).max(30)
    }),
    z.object({
      kind: z.literal('orders'),
      supplierId,
      supplierName,
      profileId: z.string().min(1).max(128).optional(),
      total: recordCount,
      filters: pegolottiAssistantViewFiltersSchema
        .pick({ query: true, number: true, from: true, to: true, source: true, toReview: true })
        .optional(),
      orders: z.array(orderSummary).max(20)
    }),
    z.object({
      kind: z.literal('cart-change'),
      supplierId,
      intentId: z.uuid(),
      label: z.string().trim().min(1).max(400)
    })
  ])
  .refine((result) => {
    if (result.kind === 'price-history') {
      return (
        result.current.supplierId === result.supplierId &&
        (!result.previous ||
          (result.previous.supplierId === result.supplierId &&
            result.previous.reference === result.current.reference &&
            result.previous.revision < result.current.revision &&
            result.previous.observedAt <= result.current.observedAt &&
            comparablePegolottiPrices(result.previous, result.current)))
      )
    }
    if (result.kind === 'document-price-history') {
      return (
        result.previousDocument.date < result.document.date &&
        result.previousAmountMicros !== result.amountMicros &&
        (result.source === 'invoice' || (!result.document.page && !result.previousDocument.page))
      )
    }
    if (result.kind === 'prices') {
      const supplier = result.supplierId ?? result.prices[0]?.supplierId
      return result.prices.every((price) => price.supplierId === supplier)
    }
    return true
  })

const invoiceReview = pegolottiInvoiceReviewSchema.and(
  z.object({ profileId: pegolottiInvoiceReviewRequestSchema.shape.profileId.optional() })
)

export const pegolottiSupplierChatResultSchema = z.union([
  pegolottiAssistantViewResultSchema,
  pegolottiConnectorLifecycleChatCardSchema,
  pegolottiSignedInstallChatCardSchema,
  orderDelegation,
  catalogueDelegation,
  stockDelegation,
  purchasingDelegation,
  pegolottiBasketDraftChangeSchema,
  pegolottiBasketReceiptCardSchema,
  pegolottiPurchasingAccessCardSchema,
  pegolottiCatalogueProductCardSchema,
  pegolottiStoreProductCardSchema,
  pegolottiTreasuryBudgetProposal,
  commercialContractImportCard,
  pegolottiRecipeCard,
  pegolottiRecipeFilePickerCard,
  pegolottiRecipeImportCard,
  pegolottiRestaurantMenuImportCard,
  pegolottiRestaurantMenuSourceCard,
  invoiceReview,
  pegolottiInvoiceRelationProposalSchema,
  pegolottiInvoiceQueueCardSchema,
  invoiceChatImportCandidateSchema,
  pegolottiPromotionRunCardSchema,
  pegolottiConnectorRequestCardSchema,
  pegolottiStockItem,
  pegolottiStockCorrectionProposal,
  supplierChatResults
])

export type PegolottiSupplierChatResult = z.infer<typeof pegolottiSupplierChatResultSchema>
export type PegolottiInvoiceReviewChatResult = z.infer<typeof invoiceReview>
export type PegolottiInvoiceDelegationChatResult = z.infer<typeof invoiceDelegation>
export type PegolottiOrderDelegationChatResult = z.infer<typeof orderDelegation>
export type PegolottiCatalogueDelegationChatResult = z.infer<typeof catalogueDelegation>
export type PegolottiPurchasingDelegationChatResult = z.infer<typeof purchasingDelegation>
export type PegolottiStockDelegationChatResult = z.infer<typeof stockDelegation>

export function readPegolottiSupplierChatResult(
  value: unknown
): PegolottiSupplierChatResult | undefined {
  return pegolottiSupplierChatResultSchema.safeParse(value).data
}

export function readPegolottiInvoiceDelegationChatResult(
  text: string
): PegolottiInvoiceDelegationChatResult | undefined {
  return readNativeDelegation(text, 'invoice-delegation', invoiceDelegation)
}

export function readPegolottiOrderDelegationChatResult(
  text: string
): PegolottiOrderDelegationChatResult | undefined {
  return readNativeDelegation(text, 'order-delegation', orderDelegation)
}

export function readPegolottiCatalogueDelegationChatResult(
  text: string
): PegolottiCatalogueDelegationChatResult | undefined {
  return readNativeDelegation(text, 'catalogue-delegation', catalogueDelegation)
}

export function readPegolottiPurchasingDelegationChatResult(
  text: string
): PegolottiPurchasingDelegationChatResult | undefined {
  return readNativeDelegation(text, 'basket-delegation', purchasingDelegation)
}

export function readPegolottiStockDelegationChatResult(
  text: string
): PegolottiStockDelegationChatResult | undefined {
  return readNativeDelegation(text, 'stock-delegation', stockDelegation)
}
