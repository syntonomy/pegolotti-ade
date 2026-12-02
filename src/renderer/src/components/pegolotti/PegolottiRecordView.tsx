import { useEffect, useId, useRef, useState, type ComponentProps } from 'react'
import { CircleAlert, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import {
  isPegolottiLiveSupplierId,
  isPegolottiPricePeriod,
  isPegolottiPriceSource,
  type PegolottiHistoricalPriceMovement,
  type PegolottiPriceFocus,
  type PegolottiPricePeriod,
  type PegolottiPriceSource,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import { RecordSelect } from './PegolottiRecordSelect'
export { RecordSelect }
import {
  pegolottiRecordWithinDates,
  selectPegolottiPriceRows
} from '../../../../shared/pegolotti-price-record-filters'
import type { PegolottiAssistantViewFilters } from '../../../../shared/pegolotti-assistant-view'
import {
  pegolottiInvoiceRecordFilter,
  type PegolottiInvoiceFilters
} from '../../../../shared/pegolotti-invoice-record-filters'
import {
  invoicePeriodFilter,
  invoicePeriods,
  priceMovementOptions,
  sortPegolottiInvoices
} from './pegolotti-record-filters'
import { PegolottiRecords } from './PegolottiRecords'
import { PegolottiInvoiceAnalysisSummary } from './PegolottiInvoiceAnalysisSummary'
import { PegolottiPriceHistory } from './PegolottiPriceHistory'
import {
  PegolottiPricePeriodToggle,
  type PegolottiPricePeriodSelection
} from './PegolottiPricePeriodToggle'
import { formatPegolottiDateRange, pegolottiPriceSourceLabels } from './pegolotti-format'

const defaultPricePeriod = 90
const priceSorts = [
  ['recent', 'Plus récentes'],
  ['name', 'Produit A–Z'],
  ['variation', 'Variation décroissante']
] as const

const invoiceSorts = [
  ['recent', 'Plus récentes'],
  ['oldest', 'Plus anciennes']
] as const

type RecordViewProps = Pick<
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

export function PegolottiRecordView({
  view,
  suppliers,
  initialSupplier,
  initialInvoiceFilters,
  initialScreenFilters,
  loadPriceMovements,
  loadPriceSeries,
  initialPriceFocus,
  loadPriceFocus,
  invoiceAnalysis,
  refreshedDay,
  documentRevision,
  invoices,
  ...recordActions
}: RecordViewProps): React.JSX.Element {
  const queryId = useId()
  const showingPrices = view === 'prices'
  const priceFilters = showingPrices ? initialScreenFilters : undefined
  const requestedPriceRange = formatPegolottiDateRange(priceFilters?.from, priceFilters?.to)
  const requestedPeriod = formatPegolottiDateRange(
    initialInvoiceFilters?.from,
    initialInvoiceFilters?.to
  )
  const [query, setQuery] = useState(priceFilters?.query ?? initialInvoiceFilters?.query ?? '')
  const [supplier, setSupplier] = useState(initialSupplier ?? 'all')
  const [filter, setFilter] = useState<string>(
    priceFilters?.movement ?? (requestedPeriod ? 'requested' : 'all')
  )
  const [sort, setSort] = useState<string>(priceFilters?.sort ?? 'recent')
  const [pricePeriod, setPricePeriod] = useState<PegolottiPricePeriodSelection>(
    requestedPriceRange
      ? 'requested'
      : isPegolottiPricePeriod(priceFilters?.period)
        ? priceFilters.period
        : defaultPricePeriod
  )
  const [priceSource, setPriceSource] = useState<PegolottiPriceSource>(
    isPegolottiPriceSource(priceFilters?.source) ? priceFilters.source : 'all'
  )
  const [priceRetry, setPriceRetry] = useState(0)
  const [priceDetail, setPriceDetail] = useState<{
    price: PegolottiHistoricalPriceMovement
    trigger?: HTMLButtonElement
  } | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [priceFocusUnavailable, setPriceFocusUnavailable] = useState(false)
  const [priceResult, setPriceResult] = useState<{
    days: PegolottiPricePeriod
    source: PegolottiPriceSource
    prices: PegolottiHistoricalPriceMovement[] | null
  } | null>(null)
  const loadedPricePeriod = pricePeriod === 'requested' ? 'all' : pricePeriod
  const activePriceDetail = showingPrices ? priceDetail : null
  const noun = showingPrices ? ['variation', 'variations'] : ['facture', 'factures']
  const priceRevision = JSON.stringify([
    refreshedDay,
    documentRevision,
    suppliers.map(({ id, lastSyncedAt }) => [id, lastSyncedAt])
  ])
  useEffect(() => {
    if (!initialPriceFocus || !loadPriceFocus) {
      return
    }
    let active = true
    const reveal = (price: PegolottiHistoricalPriceMovement | null): void => {
      if (active && price) {
        setPriceDetail((current) => current ?? { price })
      } else if (active) {
        setPriceFocusUnavailable(true)
      }
    }
    void loadPriceFocus(initialPriceFocus).then(reveal, () => reveal(null))
    return () => {
      active = false
    }
  }, [initialPriceFocus, loadPriceFocus])
  useEffect(() => {
    if (!showingPrices) {
      return
    }
    let active = true
    void loadPriceMovements(loadedPricePeriod, priceSource).then(
      (prices) => {
        if (active) {
          setPriceResult({ days: loadedPricePeriod, source: priceSource, prices })
        }
      },
      () => {
        if (active) {
          setPriceResult({ days: loadedPricePeriod, source: priceSource, prices: null })
        }
      }
    )
    return () => {
      active = false
    }
  }, [showingPrices, loadPriceMovements, loadedPricePeriod, priceSource, priceRevision, priceRetry])
  const resultMatches =
    priceResult?.days === loadedPricePeriod && priceResult.source === priceSource
  const priceLoading = showingPrices && !resultMatches
  const priceError = showingPrices && !priceLoading && priceResult?.prices === null
  const prices = resultMatches ? (priceResult.prices ?? []) : []
  const names = new Map<string, string>(suppliers.map(({ id, name }) => [id, name]))
  const supplierOptions = [
    ['all', 'Tous les fournisseurs'] as const,
    ...suppliers.map(({ id, name }) => [id, name] as const)
  ]
  const activeSupplier = names.has(supplier) ? supplier : 'all'
  const inScope = (id: string) => activeSupplier === 'all' || activeSupplier === id
  const fromRequest = filter === 'requested'
  const dateMatches = invoicePeriodFilter(fromRequest ? 'all' : filter)
  const invoiceMatches = pegolottiInvoiceRecordFilter({
    ...(fromRequest && initialInvoiceFilters),
    query
  })
  const matchingPrices = showingPrices
    ? selectPegolottiPriceRows(
        pricePeriod === 'requested'
          ? prices.filter(({ observedAt }) =>
              pegolottiRecordWithinDates(observedAt, priceFilters?.from, priceFilters?.to)
            )
          : prices,
        inScope,
        names,
        { movement: filter, query, sort }
      )
    : []
  const matchingInvoices = showingPrices
    ? []
    : sortPegolottiInvoices(
        invoices.filter(
          (invoice) =>
            inScope(invoice.supplierId) &&
            dateMatches(invoice) &&
            invoiceMatches(invoice, names.get(invoice.supplierId))
        ),
        sort
      )
  const count = showingPrices ? matchingPrices.length : matchingInvoices.length
  const filtersActive = Boolean(
    query.trim() ||
    activeSupplier !== 'all' ||
    filter !== 'all' ||
    (showingPrices && (pricePeriod !== defaultPricePeriod || priceSource !== 'all'))
  )

  function reset(): void {
    setQuery('')
    setSupplier('all')
    setFilter('all')
    setSort('recent')
    setPricePeriod(defaultPricePeriod)
    setPriceSource('all')
  }

  return (
    <>
      <div className="space-y-3">
        <section
          aria-label="Recherche et filtres"
          className="space-y-3 rounded-xl border border-border bg-card p-4"
        >
          {showingPrices && (
            <PegolottiPricePeriodToggle
              value={pricePeriod}
              requestedLabel={requestedPriceRange}
              onChange={setPricePeriod}
            />
          )}
          <div
            className={cn(
              'grid gap-3 @md/pego:grid-cols-2',
              priceFilters?.source
                ? '@4xl/pego:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]'
                : '@4xl/pego:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]'
            )}
          >
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={queryId} className="text-xs text-muted-foreground">
                Rechercher
              </Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  ref={searchInput}
                  id={queryId}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="pl-9"
                  placeholder={
                    showingPrices
                      ? 'Produit, référence ou fournisseur'
                      : 'Numéro, fichier ou fournisseur'
                  }
                />
              </div>
            </div>
            <RecordSelect
              label="Fournisseur"
              value={activeSupplier}
              options={supplierOptions}
              onChange={setSupplier}
            />
            {priceFilters?.source && (
              <RecordSelect
                label="Source du prix"
                value={priceSource}
                options={Object.entries(pegolottiPriceSourceLabels)}
                onChange={(value) => {
                  if (isPegolottiPriceSource(value)) {
                    setPriceSource(value)
                  }
                }}
              />
            )}
            <RecordSelect
              label={showingPrices ? 'Évolution' : 'Période'}
              value={filter}
              options={
                showingPrices
                  ? priceMovementOptions
                  : requestedPeriod
                    ? [...invoicePeriods, ['requested', requestedPeriod]]
                    : invoicePeriods
              }
              onChange={setFilter}
            />
            <RecordSelect
              label="Tri"
              value={sort}
              options={showingPrices ? priceSorts : invoiceSorts}
              onChange={setSort}
            />
          </div>
          <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3">
            {priceLoading ? (
              <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                <LoadingSpinner className="size-4" /> Chargement des variations…
              </p>
            ) : priceError ? (
              <p role="alert" className="flex items-center gap-2 text-xs text-destructive">
                <CircleAlert aria-hidden="true" className="size-4" />
                Les variations sont momentanément indisponibles.
              </p>
            ) : (
              <p role="status" className="text-xs text-muted-foreground">
                {count.toLocaleString('fr-FR')} {noun[count > 1 ? 1 : 0]}
              </p>
            )}
            {priceError && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setPriceResult(null)
                  setPriceRetry((previous) => previous + 1)
                }}
              >
                Réessayer
              </Button>
            )}
            {((filtersActive && count > 0) || sort !== 'recent') && (
              <Button size="xs" variant="ghost" onClick={reset}>
                Réinitialiser
              </Button>
            )}
          </div>
        </section>
        {!showingPrices && invoiceAnalysis && isPegolottiLiveSupplierId(activeSupplier) && (
          <PegolottiInvoiceAnalysisSummary
            {...invoiceAnalysis}
            supplierId={activeSupplier}
            supplierName={names.get(activeSupplier) ?? activeSupplier}
          />
        )}
        {showingPrices && priceFocusUnavailable && (
          <p role="status" className="text-sm text-muted-foreground">
            La variation sélectionnée n’est plus disponible.
          </p>
        )}
        {!priceLoading && !priceError && (
          <PegolottiRecords
            {...recordActions}
            suppliers={suppliers}
            prices={matchingPrices}
            invoices={matchingInvoices}
            view={view}
            layout="table"
            onInspectPrice={(price, trigger) => setPriceDetail({ price, trigger })}
            paginationKey={JSON.stringify([
              query,
              activeSupplier,
              filter,
              sort,
              pricePeriod,
              priceSource
            ])}
            onResetFilters={filtersActive ? reset : undefined}
          />
        )}
      </div>
      {activePriceDetail && (
        <PegolottiPriceHistory
          price={activePriceDetail.price}
          supplierName={names.get(activePriceDetail.price.supplierId)}
          loadPriceSeries={loadPriceSeries}
          onClose={() => setPriceDetail(null)}
          onRestoreFocus={() => {
            const trigger = activePriceDetail.trigger
            const target = trigger?.isConnected ? trigger : searchInput.current
            target?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}
