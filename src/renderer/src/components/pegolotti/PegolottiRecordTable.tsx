import { ChartNoAxesCombined, ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import {
  isPegolottiLiveSupplierId,
  type PegolottiHistoricalPriceMovement,
  type PegolottiInvoice,
  type PegolottiPriceRow,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import {
  ExplainPriceVariation,
  InvoiceActions,
  InvoiceDocumentState,
  PriceMovement,
  invoiceAnalysisLabels,
  type PegolottiInvoiceActions,
  type PegolottiPriceAssistant
} from './PegolottiRecordActions'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiInvoiceTitle,
  formatPegolottiPriceUnit,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

const pageSize = 25
const priceColumns = ['Produit', 'Fournisseur', 'Date', 'Prix', 'Variation']
const invoiceColumns = ['Facture', 'Fournisseur', 'Date', 'Lecture du PDF', 'Montant', 'Actions']
const rowClass =
  'grid grid-cols-2 items-start gap-x-3 gap-y-1 px-4 py-3 @4xl/records:table-row @4xl/records:px-0 @4xl/records:py-0 @4xl/records:hover:bg-accent/50'
const cellClass = 'min-w-0 @4xl/records:px-4 @4xl/records:py-3 @4xl/records:align-top'
const productClass = cn(cellClass, 'col-span-2 text-left font-medium wrap-anywhere')
const metadataClass = cn(cellClass, 'col-start-1 text-xs text-muted-foreground wrap-anywhere')
const amountClass = cn(cellClass, 'col-start-2 row-start-2 text-right font-medium tabular-nums')
const actionsClass = cn(cellClass, 'col-start-2 row-start-3 text-right')
const countFormat = new Intl.NumberFormat('fr-FR')

type BaseRecordTable = PegolottiInvoiceActions & {
  suppliers: readonly Pick<PegolottiSupplier, 'id' | 'name'>[]
  invoiceError: string | null
  onResetFilters?: () => void
}

type RecordTableProps = BaseRecordTable &
  (
    | {
        view: 'prices'
        prices: readonly PegolottiPriceRow[]
        priceAssistant?: PegolottiPriceAssistant
        onInspectPrice?: (
          price: PegolottiHistoricalPriceMovement,
          trigger: HTMLButtonElement
        ) => void
      }
    | {
        view: 'invoices'
        invoices: readonly PegolottiInvoice[]
      }
  )

function PriceRecordRow({
  price,
  supplierName,
  priceAssistant,
  onInspectPrice
}: {
  price: PegolottiPriceRow
  supplierName?: string
  priceAssistant?: PegolottiPriceAssistant
  onInspectPrice?: (price: PegolottiHistoricalPriceMovement, trigger: HTMLButtonElement) => void
}): React.JSX.Element {
  const t = useTranslate()
  const unit = formatPegolottiPriceUnit(price)
  const packaging = price.packaging === unit ? null : price.packaging
  const description = [price.variant, packaging, price.category].filter(Boolean).join(' · ')

  return (
    <tr role="row" className={rowClass}>
      <th scope="row" role="rowheader" className={productClass}>
        {onInspectPrice && ('anchor' in price || 'document' in price || 'revision' in price) ? (
          <button
            type="button"
            aria-label={t('pegolotti.navigation.76265c280ca1', 'Price history for {{value0}}', {
              value0: price.name
            })}
            aria-haspopup="dialog"
            className="inline-flex max-w-full items-center gap-1.5 rounded-sm text-left text-primary-text underline decoration-border underline-offset-3 hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring"
            onClick={(event) => onInspectPrice(price, event.currentTarget)}
          >
            <span className="min-w-0 wrap-anywhere">{price.name}</span>
            <ChartNoAxesCombined aria-hidden="true" className="size-3.5 shrink-0" />
          </button>
        ) : (
          <p>{price.name}</p>
        )}
        <p className="mt-0.5 text-xs font-normal text-muted-foreground">
          {price.reference &&
            t('pegolotti.navigation.9bee1dfbe29e', 'Ref. {{value0}} · ', {
              value0: price.reference
            })}
          {unit}
        </p>
        {description && <p className="text-xs font-normal text-muted-foreground">{description}</p>}
      </th>
      <td role="cell" className={metadataClass}>
        {supplierName}
      </td>
      <td role="cell" className={metadataClass}>
        <time dateTime={price.observedAt}>{formatPegolottiDate(price.observedAt)}</time>
      </td>
      <td role="cell" className={amountClass}>
        <p className="whitespace-nowrap">
          {'amountMicros' in price
            ? formatPegolottiUnitPrice(price.amountMicros)
            : formatPegolottiAmount(price.amountCents)}
          {price.taxBasis && ` ${price.taxBasis}`}
        </p>
        {isPegolottiLiveSupplierId(price.supplierId) && !price.taxBasis && (
          <p className="text-xs font-normal text-muted-foreground">
            {t('pegolotti.navigation.a231ddbb9f5c', 'Tax basis unspecified')}
          </p>
        )}
        {price.promotion && (
          <p className="text-xs font-normal text-muted-foreground">
            {price.promotion === 'active'
              ? t('pegolotti.navigation.1c1a629a0348', 'Promotion')
              : t('pegolotti.navigation.398d0caee5c8', 'Outside promotion')}
          </p>
        )}
      </td>
      <td role="cell" className={actionsClass}>
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <PriceMovement price={price} />
          <ExplainPriceVariation price={price} priceAssistant={priceAssistant} />
        </div>
      </td>
    </tr>
  )
}

function InvoiceRecordRow({
  invoice,
  supplierName,
  ...actions
}: PegolottiInvoiceActions & {
  invoice: PegolottiInvoice
  supplierName?: string
}): React.JSX.Element {
  const t = useTranslate()
  const invoiceTitle = formatPegolottiInvoiceTitle(invoice)
  return (
    <tr role="row" className={rowClass}>
      <th scope="row" role="rowheader" className={productClass}>
        <Button
          type="button"
          variant="link"
          size="inline"
          className="h-auto max-w-full text-left whitespace-normal wrap-anywhere"
          aria-disabled={actions.openingInvoice !== null}
          onClick={
            actions.openingInvoice === null ? () => actions.openInvoice(invoice.id) : undefined
          }
        >
          {invoiceTitle}
        </Button>
        {invoice.documentState && (
          <div className="mt-1">
            <InvoiceDocumentState state={invoice.documentState} />
          </div>
        )}
        {invoice.source === 'manual' && (
          <p className="text-xs font-normal text-muted-foreground">
            {t('pegolotti.navigation.ce0ef079fd53', 'Imported PDF')}
          </p>
        )}
      </th>
      <td role="cell" className={metadataClass}>
        {supplierName}
      </td>
      <td role="cell" className={metadataClass}>
        {invoice.issuedOn ? (
          <time dateTime={invoice.issuedOn}>{formatPegolottiDate(invoice.issuedOn)}</time>
        ) : (
          t('pegolotti.navigation.44c3f727050d', 'Date not provided')
        )}
      </td>
      <td role="cell" className={metadataClass}>
        {invoice.analysisStatus && (
          <Badge
            variant={invoice.analysisStatus === 'partial' ? 'warning' : 'outline'}
            className={
              invoice.analysisStatus === 'complete'
                ? 'border-transparent bg-status-success-background text-status-success'
                : undefined
            }
          >
            {invoiceAnalysisLabels[invoice.analysisStatus]}
          </Badge>
        )}
      </td>
      <td role="cell" className={amountClass}>
        {invoice.totalCents === null ? (
          <span className="text-xs font-normal text-muted-foreground">
            {t('pegolotti.navigation.da1b7f59ff02', 'Total not provided')}
          </span>
        ) : (
          formatPegolottiAmount(invoice.totalCents)
        )}
      </td>
      <td role="cell" className={cn(actionsClass, 'row-span-2')}>
        <div className="flex flex-wrap items-center justify-end gap-1">
          <InvoiceActions invoice={invoice} {...actions} />
        </div>
      </td>
    </tr>
  )
}

export function PegolottiRecordTable(props: RecordTableProps): React.JSX.Element {
  const t = useTranslate()
  const [page, setPage] = useState(1)
  const table = useRef<HTMLTableElement>(null)
  const isPrices = props.view === 'prices'
  const count = isPrices ? props.prices.length : props.invoices.length
  const pageCount = Math.max(1, Math.ceil(count / pageSize))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * pageSize
  const end = Math.min(start + pageSize, count)
  const columns = isPrices ? priceColumns : invoiceColumns
  const supplierNames = new Map(props.suppliers.map(({ id, name }) => [id, name]))

  function changePage(next: number): void {
    setPage(next)
    table.current?.focus({ preventScroll: true })
    table.current?.scrollIntoView({ block: 'start', behavior: motionSafeScrollBehavior() })
  }

  return (
    <Card className="@container/records min-w-0 gap-0 border-border py-0 shadow-xs">
      {!isPrices && props.invoiceError && (
        <p role="alert" className="border-b border-border px-4 py-3 text-sm text-destructive">
          {props.invoiceError}
        </p>
      )}
      {count ? (
        <>
          <table
            ref={table}
            role="table"
            tabIndex={-1}
            aria-label={
              isPrices
                ? t('pegolotti.navigation.19b88b35dc21', 'Price changes')
                : t('pegolotti.navigation.210490849f56', 'Saved invoices')
            }
            className="block w-full text-left text-sm @4xl/records:table"
          >
            <thead
              role="rowgroup"
              className="sr-only border-b border-border bg-muted @4xl/records:not-sr-only @4xl/records:table-header-group"
            >
              <tr role="row">
                {columns.map((column, index) => (
                  <th
                    key={column}
                    scope="col"
                    role="columnheader"
                    className={cn(
                      'px-4 py-2.5 text-xs font-medium text-muted-foreground',
                      index >= columns.length - 2 && 'text-right'
                    )}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody
              role="rowgroup"
              className="block divide-y divide-border @4xl/records:table-row-group"
            >
              {props.view === 'prices'
                ? props.prices
                    .slice(start, end)
                    .map((price) => (
                      <PriceRecordRow
                        key={JSON.stringify([
                          price.supplierId,
                          price.reference,
                          'anchor' in price
                            ? price.anchor
                            : 'document' in price
                              ? [price.source, price.document.id, price.document.line]
                              : 'revision' in price
                                ? price.revision
                                : price.observedAt
                        ])}
                        price={price}
                        supplierName={supplierNames.get(price.supplierId)}
                        priceAssistant={props.priceAssistant}
                        onInspectPrice={props.onInspectPrice}
                      />
                    ))
                : props.invoices
                    .slice(start, end)
                    .map((invoice) => (
                      <InvoiceRecordRow
                        key={invoice.id}
                        invoice={invoice}
                        supplierName={supplierNames.get(invoice.supplierId)}
                        openInvoice={props.openInvoice}
                        openingInvoice={props.openingInvoice}
                        onInspectInvoice={props.onInspectInvoice}
                        onReviewInvoice={props.onReviewInvoice}
                        renderInvoiceAction={props.renderInvoiceAction}
                      />
                    ))}
            </tbody>
          </table>
          {pageCount > 1 && (
            <nav
              aria-label={t('pegolotti.navigation.ca2b5a7f2e9a', 'Result pages')}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3"
            >
              <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
                {countFormat.format(start + 1)}–{countFormat.format(end)}{' '}
                {t('pegolotti.navigation.d7d23d3c8601', 'out of')} {countFormat.format(count)}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage === 1}
                  onClick={() => changePage(currentPage - 1)}
                >
                  <ChevronLeft aria-hidden="true" />
                  {t('pegolotti.navigation.1c48ec082aac', 'Previous')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage === pageCount}
                  onClick={() => changePage(currentPage + 1)}
                >
                  {t('pegolotti.navigation.49fb17222d8d', 'Next')}
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </nav>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
          <p className="text-sm text-muted-foreground">
            {props.onResetFilters
              ? isPrices
                ? t('pegolotti.navigation.e2e5e0213c1a', 'No price changes for this selection.')
                : t('pegolotti.navigation.49a335cad34a', 'No invoices for this selection.')
              : isPrices
                ? t('pegolotti.navigation.3ef04c3b6354', 'No price changes during this period.')
                : t('pegolotti.navigation.b4a549ebc483', 'No invoices saved yet.')}
          </p>
          {props.onResetFilters && (
            <Button variant="outline" size="sm" onClick={props.onResetFilters}>
              {t('pegolotti.navigation.10ad1e9931d8', 'Reset filters')}
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}
