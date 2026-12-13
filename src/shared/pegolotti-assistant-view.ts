import * as z from 'zod'
import {
  PEGOLOTTI_PRICE_PERIODS,
  PEGOLOTTI_PRICE_SOURCES,
  type PegolottiLiveSupplierId,
  type PegolottiPriceFocus
} from './pegolotti'
import type { PegolottiBasketReceiptTarget } from './pegolotti-basket-receipt'
import { PEGOLOTTI_BUSINESS_PAGES, type PegolottiBusinessRoute } from './pegolotti-business-modules'
import { pegolottiCatalogueFiltersSchema } from './pegolotti-catalogue-search'
import { pegolottiInvoiceReviewTargetSchema } from './pegolotti-invoice-review'
import {
  PEGOLOTTI_LOG_OPERATIONS,
  PEGOLOTTI_LOG_PERIOD_DAYS,
  PEGOLOTTI_LOG_RESOLUTIONS
} from './pegolotti-logs'
import type { PegolottiRecipeFocus } from './pegolotti-recipe-chat'
import { PEGOLOTTI_STORE_UNITS } from './pegolotti-restaurant-store'
import type { PegolottiSupplierChatResult } from './pegolotti-supplier-chat'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_OPEN_ASSISTANT_VIEW_TOOL = 'ouvrir_interface_pegolotti'

const destination = z.enum(PEGOLOTTI_BUSINESS_PAGES.map(({ route }) => route))
const supplierRoutes = ['suppliers', 'catalogue', 'orders', 'invoices', 'prices', 'logs'] as const
const supplierDestinations: ReadonlySet<PegolottiBusinessRoute> = new Set(supplierRoutes)

const viewReason = z.enum(['demande-explicite', 'widget-indisponible'])
export const pegolottiAssistantViewFiltersSchema = z.strictObject({
  query: z.string().trim().min(1).max(200).optional(),
  number: z.string().trim().min(1).max(256).optional(),
  from: z.iso.date().optional().describe('Début inclus de la période, au format AAAA-MM-JJ.'),
  to: z.iso.date().optional().describe('Fin incluse de la période, au format AAAA-MM-JJ.'),
  catalogue: pegolottiCatalogueFiltersSchema.optional(),
  logs: z
    .strictObject({
      operation: z.enum(PEGOLOTTI_LOG_OPERATIONS).optional(),
      category: z.enum(['action', 'warning', 'incident', 'activity']).optional(),
      periodDays: z.literal(PEGOLOTTI_LOG_PERIOD_DAYS).optional(),
      resolution: z.enum(PEGOLOTTI_LOG_RESOLUTIONS).optional()
    })
    .optional(),
  status: z.enum(['all', 'attention', 'connected', 'manual', 'archived']).optional(),
  unit: z.enum(PEGOLOTTI_STORE_UNITS).optional(),
  category: z.string().trim().min(1).max(500).optional(),
  period: z.literal(PEGOLOTTI_PRICE_PERIODS).optional(),
  source: z.enum(PEGOLOTTI_PRICE_SOURCES).optional(),
  movement: z.enum(['all', 'increase', 'decrease']).optional(),
  sort: z.enum(['recent', 'name', 'variation']).optional(),
  toReview: z.boolean().optional()
})
export type PegolottiAssistantViewFilters = z.infer<typeof pegolottiAssistantViewFiltersSchema>

const supportedFilters: Partial<
  Record<PegolottiBusinessRoute, (keyof PegolottiAssistantViewFilters)[]>
> = {
  suppliers: ['query', 'status'],
  catalogue: ['query', 'catalogue'],
  logs: ['logs'],
  store: ['query', 'unit'],
  stocks: ['query'],
  'supplier-discovery': ['query'],
  recipes: ['query', 'category'],
  invoices: ['query', 'from', 'to'],
  orders: ['query', 'number', 'from', 'to', 'source', 'toReview'],
  prices: ['query', 'from', 'to', 'period', 'source', 'movement', 'sort']
}

export function pegolottiAssistantViewAcceptsFilters(
  route: PegolottiBusinessRoute,
  filters?: PegolottiAssistantViewFilters
): boolean {
  if (!filters) {
    return true
  }
  return (
    !(filters.from && filters.to && filters.from > filters.to) &&
    !(route === 'orders' && filters.source === 'order') &&
    Object.keys(filters).every((key) => supportedFilters[route]?.some((filter) => filter === key))
  )
}

export const pegolottiAssistantViewToolInput = z.strictObject({
  ecran: destination,
  fournisseur: pegolottiLiveSupplierIdSchema.optional(),
  motif: viewReason.optional(),
  filtres: pegolottiAssistantViewFiltersSchema.optional()
})

export const pegolottiAssistantViewResultSchema = z
  .strictObject({
    kind: z.literal('assistant-view'),
    profileId: z.string().min(1).max(128),
    destination,
    supplierId: pegolottiLiveSupplierIdSchema.optional(),
    motif: viewReason.optional(),
    filters: pegolottiAssistantViewFiltersSchema.optional()
  })
  .refine(
    ({ destination, supplierId, filters }) =>
      (!supplierId || supplierDestinations.has(destination)) &&
      pegolottiAssistantViewAcceptsFilters(destination, filters)
  )

export type PegolottiAssistantViewToolInput = z.infer<typeof pegolottiAssistantViewToolInput>
type ViewResult = z.infer<typeof pegolottiAssistantViewResultSchema>

export function pegolottiAssistantViewReceipt(
  input: PegolottiAssistantViewToolInput,
  profileId: string
): ViewResult | undefined {
  const { ecran, fournisseur, motif, filtres } = input
  return pegolottiAssistantViewResultSchema.safeParse({
    kind: 'assistant-view',
    profileId,
    destination: ecran,
    ...(fournisseur && { supplierId: fournisseur }),
    ...(motif && { motif }),
    ...(filtres && { filters: filtres })
  }).data
}

export function pegolottiAssistantViewMatchesCall(
  result: ViewResult,
  tool: string,
  input: unknown
): boolean {
  const args = pegolottiAssistantViewToolInput.safeParse(input).data
  return (
    tool === PEGOLOTTI_OPEN_ASSISTANT_VIEW_TOOL &&
    args?.ecran === result.destination &&
    args.fournisseur === result.supplierId &&
    args.motif === result.motif &&
    JSON.stringify(args.filtres) === JSON.stringify(result.filters)
  )
}

type ProfileFocus = { profileId: string }
type DocumentFocus = ProfileFocus & { id: string }
type SupplierFocus = { supplierId?: PegolottiLiveSupplierId }
type PlainDestination =
  | 'overview'
  | 'connections'
  | 'formation'
  | 'graph'
  | 'pos'
  | 'stocks'
  | 'treasury'
  | 'statistics'
  | 'supplier-discovery'

export type PegolottiAssistantView = { filters?: PegolottiAssistantViewFilters } & (
  | { destination: PlainDestination }
  | ({
      destination: 'suppliers'
      connectionFocus?: ProfileFocus
      conditionsFocus?: ProfileFocus
    } & SupplierFocus)
  | ({
      destination: 'catalogue'
      productId?: string
      promotionFocus?: ProfileFocus
    } & SupplierFocus)
  | ({ destination: 'orders'; orderFocus?: DocumentFocus } & SupplierFocus)
  | ({
      destination: 'invoices'
      invoiceFocus?: DocumentFocus
    } & SupplierFocus)
  | ({ destination: 'prices'; priceFocus?: PegolottiPriceFocus } & SupplierFocus)
  | ({ destination: 'logs' } & SupplierFocus)
  | {
      destination: 'store'
      focus?: ProfileFocus & { productId: string }
    }
  | {
      destination: 'preparation'
      basketReceipt?: PegolottiBasketReceiptTarget
    }
  | { destination: 'recipes'; focus?: PegolottiRecipeFocus }
)

export function pegolottiAssistantView(
  result: PegolottiSupplierChatResult,
  profileId: string
): PegolottiAssistantView | undefined {
  if ('profileId' in result && result.profileId && result.profileId !== profileId) {
    return undefined
  }
  const supplierId = 'supplierId' in result ? result.supplierId : undefined
  switch (result.kind) {
    case 'assistant-view':
      return { destination: result.destination, supplierId, filters: result.filters }
    case 'connection':
      return {
        destination: 'suppliers',
        supplierId,
        connectionFocus: supplierId ? { profileId } : undefined
      }
    case 'connector-request':
    case 'connector-lifecycle':
      return { destination: 'suppliers', supplierId }
    case 'commercial-contract-import':
      return { destination: 'suppliers', supplierId, conditionsFocus: { profileId } }
    case 'catalogue-product':
      return { destination: 'catalogue', supplierId, productId: result.productId }
    case 'catalogue-delegation':
    case 'cart-change':
      return { destination: 'catalogue', supplierId }
    case 'promotion-run':
      return result.receipt?.status === 'done'
        ? { destination: 'catalogue', supplierId, promotionFocus: { profileId } }
        : { destination: 'suppliers', supplierId }
    case 'invoices': {
      const target =
        result.total === 1
          ? pegolottiInvoiceReviewTargetSchema.safeParse({
              supplierId,
              invoiceId: result.invoices[0]?.id
            }).data
          : undefined
      return {
        destination: 'invoices',
        supplierId,
        ...(result.filters && { filters: result.filters }),
        invoiceFocus: target && { profileId, id: target.invoiceId }
      }
    }
    case 'invoice-review':
    case 'invoice-relation-proposal':
      return {
        destination: 'invoices',
        supplierId,
        invoiceFocus: { id: result.invoiceId, profileId }
      }
    case 'invoice-queue':
    case 'invoice-delegation':
    case 'invoice-chat-import':
      return { destination: 'invoices', supplierId }
    case 'orders': {
      const order = result.total === 1 ? result.orders[0] : undefined
      return {
        destination: 'orders',
        supplierId,
        ...(result.filters && { filters: result.filters }),
        orderFocus: order && { profileId, id: order.id }
      }
    }
    case 'order-delegation':
      return {
        destination: 'orders',
        supplierId,
        orderFocus: result.orderId ? { profileId, id: result.orderId } : undefined
      }
    case 'prices':
      return {
        destination: 'prices',
        supplierId,
        ...(result.filters && { filters: result.filters })
      }
    case 'price-history':
      return {
        destination: 'prices',
        supplierId,
        priceFocus: {
          profileId,
          supplierId: result.supplierId,
          reference: result.current.reference,
          revision: result.current.revision
        }
      }
    case 'document-price-history':
      return {
        destination: 'prices',
        supplierId,
        priceFocus: {
          profileId,
          supplierId: result.supplierId,
          source: result.source,
          documentId: result.document.id,
          line: result.document.line
        }
      }
    case 'store-product':
      return { destination: 'store', focus: { profileId, productId: result.productId } }
    case 'basket-receipt':
      return {
        destination: 'preparation',
        basketReceipt: { profileId, receiptId: result.receiptId }
      }
    case 'basket-draft-change':
    case 'basket-delegation':
    case 'basket-supplier-access':
      return { destination: 'preparation' }
    case 'stock-item':
    case 'stock-delegation':
    case 'stock-correction-proposal':
      return { destination: 'stocks' }
    case 'treasury-budget-proposal':
      return { destination: 'treasury' }
    case 'recipe-detail':
      return {
        destination: 'recipes',
        focus: { profileId, target: result.target, preparation: result.preparation }
      }
    case 'recipe-import':
    case 'recipe-file-picker':
    case 'restaurant-menu-import':
    case 'restaurant-menu-source':
      return { destination: 'recipes' }
    case 'signed-install':
      return { destination: 'logs' }
  }
}
