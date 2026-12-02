import type {
  PegolottiInvoice,
  PegolottiOrder,
  PegolottiSupplier,
  PegolottiSupplierId
} from './pegolotti'
import type { PegolottiInvoiceVersionScope } from './pegolotti-invoice-versions'

export type PegolottiSupplierRecordsView = 'suppliers' | 'invoices' | 'orders' | 'prices'
export type PegolottiSupplierRecordsScope =
  | PegolottiSupplierRecordsView
  | 'connections'
  | 'training'

export type PegolottiSupplierRecordsApi = {
  supplierRecords(view: PegolottiSupplierRecordsScope): Promise<PegolottiSupplierRecords>
  reconstructedOrderId(scope: PegolottiInvoiceVersionScope): Promise<string | null>
  invoiceRecord(scope: PegolottiInvoiceVersionScope): Promise<PegolottiInvoice | null>
}

export type PegolottiSupplierOrderPreview = Pick<
  PegolottiOrder,
  'id' | 'supplierId' | 'reference' | 'orderedOn' | 'sourceInvoiceIssuedOn' | 'totalCents'
>

export type PegolottiSupplierOverviewRecords = {
  supplierId: PegolottiSupplierId
  orderCount: number
  detailedOrderCount: number
  recentOrders: PegolottiSupplierOrderPreview[]
  invoiceCount: number
  recentInvoices: PegolottiInvoice[]
  priceCount: number
  latestPrice?: string
}

export type PegolottiSupplierRecords = { suppliers: PegolottiSupplier[] } & (
  | { view: 'suppliers'; overview: PegolottiSupplierOverviewRecords[] }
  | { view: 'invoices'; invoices: PegolottiInvoice[] }
  | { view: 'orders'; orders: PegolottiOrder[] }
  | { view: 'prices' }
  | { view: 'connections' }
  | {
      view: 'training'
      invoices: PegolottiInvoice[]
      storeExample: { productId: string; productName: string } | null
    }
)
