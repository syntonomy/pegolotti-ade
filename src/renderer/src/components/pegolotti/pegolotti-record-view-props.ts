import type { ComponentProps } from 'react'

import type {
  PegolottiHistoricalPriceMovement,
  PegolottiPriceFocus,
  PegolottiPricePeriod,
  PegolottiPriceSource,
  PegolottiSupplier
} from '../../../../shared/pegolotti'

import type { PegolottiAssistantViewFilters } from '../../../../shared/pegolotti-assistant-view'
import type { PegolottiInvoiceFilters } from '../../../../shared/pegolotti-invoice-record-filters'

import type { PegolottiRecords } from './PegolottiRecords'
import type { PegolottiInvoiceAnalysisSummary } from './PegolottiInvoiceAnalysisSummary'
import type { PegolottiPriceHistory } from './PegolottiPriceHistory'

export type RecordViewProps = Pick<
  ComponentProps<typeof PegolottiRecords>,
  | 'invoices'
  | 'openInvoice'
  | 'openingInvoice'
  | 'invoiceError'
  | 'onReviewInvoice'
  | 'priceAssistant'
> & {
  view: 'prices' | 'invoices'
  suppliers: readonly Pick<PegolottiSupplier, 'id' | 'name' | 'lastSyncedAt'>[]
  initialSupplier?: string
  initialInvoiceFilters?: PegolottiInvoiceFilters
  initialScreenFilters?: PegolottiAssistantViewFilters
  loadPriceMovements: (
    days: PegolottiPricePeriod,
    source: PegolottiPriceSource
  ) => Promise<PegolottiHistoricalPriceMovement[]>
  loadPriceSeries: ComponentProps<typeof PegolottiPriceHistory>['loadPriceSeries']
  initialPriceFocus?: PegolottiPriceFocus
  loadPriceFocus?: (focus: PegolottiPriceFocus) => Promise<PegolottiHistoricalPriceMovement | null>
  invoiceAnalysis?: Pick<
    ComponentProps<typeof PegolottiInvoiceAnalysisSummary>,
    'load' | 'revision'
  >
  refreshedDay: string
  documentRevision: number
}
