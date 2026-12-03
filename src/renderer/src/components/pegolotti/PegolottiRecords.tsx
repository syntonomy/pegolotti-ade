import { ChartNoAxesCombined, FileText } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/class-names'
import { useId } from 'react'
import {
  isPegolottiLiveSupplierId,
  type PegolottiHistoricalPriceMovement,
  type PegolottiInvoice,
  type PegolottiPriceRow,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiInvoiceTitle
} from './pegolotti-format'
import {
  ExplainPriceVariation,
  InvoiceActions,
  InvoiceDocumentState,
  PriceMovement,
  invoiceAnalysisLabels,
  type PegolottiInvoiceActions,
  type PegolottiPriceAssistant
} from './PegolottiRecordActions'
import { PegolottiRecordTable } from './PegolottiRecordTable'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiRecords({
  suppliers,
  prices,
  invoices,
  openInvoice,
  openingInvoice,
  invoiceError,
  priceAssistant,
  onInspectPrice,
  onInspectInvoice,
  onReviewInvoice,
  renderInvoiceAction,
  resultSubtitle,
  resultTotal,
  layout,
  paginationKey,
  onResetFilters,
  view = 'overview'
}: {
  suppliers: readonly Pick<PegolottiSupplier, 'id' | 'name'>[]
  prices: readonly PegolottiPriceRow[]
  invoices: readonly PegolottiInvoice[]
  invoiceError: string | null
  priceAssistant?: PegolottiPriceAssistant
  onInspectPrice?: (price: PegolottiHistoricalPriceMovement, trigger: HTMLButtonElement) => void
  resultSubtitle?: string
  resultTotal?: number
  layout?: 'table' | 'widget'
  paginationKey?: string
  onResetFilters?: () => void
  view?: 'overview' | 'prices' | 'invoices'
} & PegolottiInvoiceActions): React.JSX.Element {
  const t = useTranslate()
  const pricesHeading = useId()
  const invoicesHeading = useId()
  if (layout === 'table' && view !== 'overview') {
    return view === 'prices' ? (
      <PegolottiRecordTable
        key={`prices:${paginationKey ?? ''}`}
        view="prices"
        prices={prices}
        suppliers={suppliers}
        openInvoice={openInvoice}
        openingInvoice={openingInvoice}
        invoiceError={invoiceError}
        priceAssistant={priceAssistant}
        onInspectPrice={onInspectPrice}
        onResetFilters={onResetFilters}
      />
    ) : (
      <PegolottiRecordTable
        key={`invoices:${paginationKey ?? ''}`}
        view="invoices"
        invoices={invoices}
        suppliers={suppliers}
        openInvoice={openInvoice}
        openingInvoice={openingInvoice}
        invoiceError={invoiceError}
        onInspectInvoice={onInspectInvoice}
        onReviewInvoice={onReviewInvoice}
        renderInvoiceAction={renderInvoiceAction}
        onResetFilters={onResetFilters}
      />
    )
  }

  const isSearchResult = resultTotal !== undefined
  const widget = layout === 'widget'
  const hasPriceMovement = prices.some(
    (price) => price.previousAmountCents !== null && price.previousAmountCents !== price.amountCents
  )
  const resultSupplierName = isSearchResult && suppliers.length === 1 ? suppliers[0]?.name : null
  const supplierNames = new Map(suppliers.map((supplier) => [supplier.id, supplier.name]))
  const hasFirstSupplierReading = prices.some(
    (price) => isPegolottiLiveSupplierId(price.supplierId) && price.previousAmountCents === null
  )

  return (
    <div
      className={
        view === 'overview'
          ? 'grid items-start gap-4 @3xl/pego:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]'
          : 'grid gap-4'
      }
    >
      {view !== 'invoices' && (
        <Card className={cn('gap-0 border-border py-0 shadow-xs', widget && 'shadow-none')}>
          <section aria-labelledby={pricesHeading} className="min-w-0">
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-4 @md/pego:px-5">
              <span
                className={cn(
                  widget &&
                    'grid size-8 shrink-0 place-items-center rounded-md bg-status-success-background text-status-success'
                )}
              >
                <ChartNoAxesCombined
                  aria-hidden="true"
                  className={cn('size-4', !widget && 'text-muted-foreground')}
                />
              </span>
              <h2
                id={pricesHeading}
                className={isSearchResult ? 'text-sm font-semibold' : 'text-base font-semibold'}
              >
                {widget && hasPriceMovement
                  ? t('pegolotti.desktop.cc21d064b07a', 'Price changes')
                  : resultSupplierName
                    ? t('pegolotti.desktop.cd64f577608f', 'Price · {{value0}}', {
                        value0: resultSupplierName
                      })
                    : t('pegolotti.desktop.f5e8003128cf', 'Latest collected prices')}
              </h2>
              {isSearchResult && resultTotal > prices.length && (
                <p className="ml-auto text-xs text-muted-foreground">
                  {prices.length} {t('pegolotti.desktop.b50dceff3de7', 'out of')} {resultTotal}{' '}
                  {t('pegolotti.desktop.6eb60c1fdf80', 'results')}
                </p>
              )}
            </div>
            {hasFirstSupplierReading && !isSearchResult && (
              <p className="border-b border-border px-4 py-3 text-xs text-muted-foreground @md/pego:px-5">
                {t(
                  'pegolotti.desktop.38b3189371e6',
                  'A change appears after two comparable collections for the same reference.'
                )}
              </p>
            )}
            {prices.length ? (
              <ul className="divide-y divide-border">
                {prices.map((price) => (
                  <li
                    key={`${price.supplierId}:${price.reference}`}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 @md/pego:px-5"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">{price.name}</p>
                      <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">
                        {supplierNames.get(price.supplierId)} · {price.unit}{' '}
                        {t('pegolotti.desktop.c756525fa222', '· Ref.')} {price.reference}
                      </p>
                      {(price.variant ||
                        price.category ||
                        (price.packaging && price.packaging !== price.unit)) && (
                        <p className="break-words text-xs text-muted-foreground">
                          {[
                            price.variant,
                            price.packaging !== price.unit && price.packaging,
                            price.category
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {t('pegolotti.desktop.ff4f8209ea79', 'On')}{' '}
                        <time dateTime={price.observedAt}>
                          {formatPegolottiDate(price.observedAt)}
                        </time>
                      </p>
                    </div>
                    <div className="ml-auto shrink-0 text-right">
                      <p className="text-sm font-medium tabular-nums">
                        {formatPegolottiAmount(price.amountCents)}
                        {price.taxBasis && ` ${price.taxBasis}`}
                      </p>
                      {isPegolottiLiveSupplierId(price.supplierId) && !price.taxBasis && (
                        <p className="text-xs text-muted-foreground">
                          {t('pegolotti.desktop.56c414c3b63e', 'Tax basis unspecified')}
                        </p>
                      )}
                      {price.promotion && (
                        <p className="text-xs text-muted-foreground">
                          {price.promotion === 'active'
                            ? t('pegolotti.desktop.d9c2edfd219b', 'Promotion')
                            : t('pegolotti.desktop.4f5e2125f353', 'Outside promotion')}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <PriceMovement price={price} />
                        <ExplainPriceVariation price={price} priceAssistant={priceAssistant} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-5 text-sm text-muted-foreground @md/pego:px-5">
                {isSearchResult
                  ? t('pegolotti.desktop.20449646743a', 'No prices match this search.')
                  : t('pegolotti.desktop.4f5d273ccc27', 'No prices collected yet.')}
              </p>
            )}
          </section>
        </Card>
      )}
      {view !== 'prices' && (
        <Card className={cn('gap-0 border-border py-0 shadow-xs', widget && 'shadow-none')}>
          <section aria-labelledby={invoicesHeading} className="min-w-0">
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-4 @md/pego:px-5">
              <span
                className={cn(
                  widget &&
                    'grid size-8 shrink-0 place-items-center rounded-md bg-status-warning-background text-status-warning-foreground'
                )}
              >
                <FileText
                  aria-hidden="true"
                  className={cn('size-4', !widget && 'text-muted-foreground')}
                />
              </span>
              <div className="min-w-0">
                <h2
                  id={invoicesHeading}
                  className={isSearchResult ? 'text-sm font-semibold' : 'text-base font-semibold'}
                >
                  {resultSupplierName
                    ? t('pegolotti.desktop.49141f07e942', 'Invoices · {{value0}}', {
                        value0: resultSupplierName
                      })
                    : t('pegolotti.desktop.0f7d002775d8', 'Retrieved invoices')}
                </h2>
                {resultSubtitle && (
                  <p className="wrap-anywhere text-xs text-muted-foreground">{resultSubtitle}</p>
                )}
              </div>
              {isSearchResult && resultTotal > invoices.length && (
                <p className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {invoices.length} {t('pegolotti.desktop.b50dceff3de7', 'out of')} {resultTotal}{' '}
                  {t('pegolotti.desktop.6eb60c1fdf80', 'results')}
                </p>
              )}
            </div>
            {invoiceError && (
              <p
                role="alert"
                className="border-b border-border px-4 py-3 text-sm text-destructive @md/pego:px-5"
              >
                {invoiceError}
              </p>
            )}
            {invoices.length ? (
              <ul className="divide-y divide-border">
                {invoices.map((invoice) => {
                  const invoiceTitle = formatPegolottiInvoiceTitle(invoice)
                  return (
                    <li
                      key={invoice.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 @md/pego:px-5"
                    >
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium">{invoiceTitle}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                          {supplierNames.get(invoice.supplierId)}
                          {invoice.source === 'manual' &&
                            t('pegolotti.desktop.dd48457c3954', ' · Imported PDF')}{' '}
                          ·{' '}
                          {invoice.issuedOn ? (
                            <time dateTime={invoice.issuedOn}>
                              {formatPegolottiDate(invoice.issuedOn)}
                            </time>
                          ) : (
                            t('pegolotti.desktop.a6f62c308e90', 'Date not provided')
                          )}
                        </p>
                        {invoice.analysisStatus && (
                          <p className="text-xs text-muted-foreground">
                            {invoiceAnalysisLabels[invoice.analysisStatus]}
                          </p>
                        )}
                        {invoice.documentState && (
                          <div className="mt-1">
                            <InvoiceDocumentState state={invoice.documentState} />
                          </div>
                        )}
                      </div>
                      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                        {invoice.totalCents === null ? (
                          <span className="text-xs text-muted-foreground">
                            {t('pegolotti.desktop.a6dc7a4512d0', 'Total not provided')}
                          </span>
                        ) : (
                          <span className="text-sm font-medium tabular-nums">
                            {formatPegolottiAmount(invoice.totalCents)}
                          </span>
                        )}
                        <InvoiceActions
                          invoice={invoice}
                          openingInvoice={openingInvoice}
                          openInvoice={openInvoice}
                          onInspectInvoice={onInspectInvoice}
                          onReviewInvoice={onReviewInvoice}
                          renderInvoiceAction={renderInvoiceAction}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="px-4 py-5 text-sm text-muted-foreground @md/pego:px-5">
                {isSearchResult
                  ? t('pegolotti.desktop.e0039a774ed5', 'No invoices match this search.')
                  : t('pegolotti.desktop.b926f0f5abfa', 'No invoice PDFs saved yet.')}
              </p>
            )}
          </section>
        </Card>
      )}
    </div>
  )
}
