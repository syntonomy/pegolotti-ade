import { Search, X } from 'lucide-react'
import { useId, useState, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiAssistantViewFilters } from '../../../../shared/pegolotti-assistant-view'
import { pegolottiRecordWithinDates } from '../../../../shared/pegolotti-price-record-filters'
import { countOrderLinesToReview, PegolottiOrders } from './PegolottiOrders'
import { RecordSelect } from './PegolottiRecordView'
import { pegolottiRecordSearch } from './pegolotti-record-filters'
import { formatPegolottiDateRange } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

const pageSize = 30
const origins = [
  ['all', 'Toutes les sources'],
  ['portal', 'Commandes du portail'],
  ['invoice', 'Reconstituées depuis une facture']
] as const

export function PegolottiOrdersView({
  orders,
  supplierNames,
  initialSupplier,
  initialOrderId,
  initialScreenFilters,
  ...invoiceActions
}: Omit<ComponentProps<typeof PegolottiOrders>, 'onShowMore' | 'initialOrderId'> & {
  initialSupplier?: PegolottiLiveSupplierId
  initialOrderId?: string
  initialScreenFilters?: PegolottiAssistantViewFilters
}): React.JSX.Element {
  const t = useTranslate()
  const searchId = useId()
  const [supplier, setSupplier] = useState<string>(initialSupplier ?? 'all')
  const [query, setQuery] = useState(initialScreenFilters?.query ?? '')
  const [number, setNumber] = useState(initialScreenFilters?.number)
  const [origin, setOrigin] = useState<string>(
    origins.find(([value]) => value === initialScreenFilters?.source)?.[0] ?? 'all'
  )
  const [onlyToReview, setOnlyToReview] = useState(initialScreenFilters?.toReview ?? false)
  const [dateRange, setDateRange] = useState({
    from: initialScreenFilters?.from,
    to: initialScreenFilters?.to
  })
  const period = formatPegolottiDateRange(dateRange.from, dateRange.to)
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const matches = pegolottiRecordSearch(query)
  const expectedNumber = number?.toLocaleLowerCase('fr')
  const matchingOrders = orders.filter(
    (order) =>
      (supplier === 'all' || order.supplierId === supplier) &&
      (origin === 'all' || origin === (order.source ?? 'portal')) &&
      (!expectedNumber || order.reference.toLocaleLowerCase('fr') === expectedNumber) &&
      pegolottiRecordWithinDates(
        order.orderedOn ?? order.sourceInvoiceIssuedOn,
        dateRange.from,
        dateRange.to
      ) &&
      matches(
        order.reference,
        supplierNames.get(order.supplierId),
        ...order.lines.flatMap((line) => [line.name, line.reference])
      )
  )
  const ordersToReview = matchingOrders.filter((order) => countOrderLinesToReview(order) > 0)
  const filtered = onlyToReview ? ordersToReview : matchingOrders
  const filteredOut = orders.length > 0 && filtered.length === 0
  const focus =
    initialSupplier === supplier ? filtered.find((order) => order.id === initialOrderId) : undefined
  const visibleOrders = filtered.slice(0, visibleCount)
  if (focus && !visibleOrders.includes(focus)) {
    visibleOrders.unshift(focus)
  }
  const missingFocusedOrder =
    initialOrderId &&
    initialSupplier === supplier &&
    !orders.some((order) => order.supplierId === supplier && order.id === initialOrderId)
  return (
    <div className="space-y-3">
      <div className="grid items-end gap-3 rounded-xl border border-border bg-card p-4 @xl/pego:grid-cols-[minmax(14rem,1fr)_minmax(10rem,15rem)_minmax(10rem,16rem)]">
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={searchId} className="text-xs text-muted-foreground">
            {t('pegolotti.orders.34e12b77437b', 'Search')}
          </label>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              value={query}
              placeholder={t('pegolotti.orders.0727f84a54cb', 'Order number or item')}
              className="pl-9"
              onChange={(event) => {
                setQuery(event.target.value)
                setVisibleCount(pageSize)
              }}
            />
          </div>
        </div>
        <RecordSelect
          label={t('pegolotti.orders.d3b30885f7fc', 'Supplier')}
          value={supplier}
          options={[['all', 'Tous les fournisseurs'], ...Array.from(supplierNames)]}
          onChange={(selected) => {
            setSupplier(selected)
            setVisibleCount(pageSize)
          }}
        />
        <RecordSelect
          label={t('pegolotti.orders.88ac6500c0bc', 'Source')}
          value={origin}
          options={origins}
          onChange={(selected) => {
            setOrigin(selected)
            setVisibleCount(pageSize)
          }}
        />
        <div className="flex flex-wrap gap-2 @xl/pego:col-span-3">
          <Button
            type="button"
            variant={onlyToReview ? 'secondary' : 'outline'}
            size="sm"
            aria-pressed={onlyToReview}
            onClick={() => {
              setOnlyToReview((enabled) => !enabled)
              setVisibleCount(pageSize)
            }}
          >
            {t('pegolotti.orders.6fe12eec9b6d', 'Items to match ·')}{' '}
            {ordersToReview.length.toLocaleString('fr-FR')}{' '}
            {ordersToReview.length === 1
              ? t('pegolotti.orders.ef13cbde638c', 'order')
              : t('pegolotti.orders.54ba6d3de933', 'orders')}
          </Button>
          {period && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={t('pegolotti.orders.11f9b1a5d379', 'Clear period {{value0}}', {
                value0: period
              })}
              onClick={() => {
                setDateRange({ from: undefined, to: undefined })
                setVisibleCount(pageSize)
              }}
            >
              {period} <X aria-hidden="true" />
            </Button>
          )}
          {number && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="max-w-full"
              aria-label={t('pegolotti.orders.7fd7365c6cc5', 'Clear exact number {{value0}}', {
                value0: number
              })}
              onClick={() => {
                setNumber(undefined)
                setVisibleCount(pageSize)
              }}
            >
              <span className="min-w-0 truncate">
                {t('pegolotti.orders.58d69707ba5e', 'No.')} {number}
              </span>{' '}
              <X aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      {missingFocusedOrder && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.orders.e3846ccbfd7e', 'This order is no longer available in this profile.')}
        </p>
      )}
      {filteredOut ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <p role="status" className="text-sm text-muted-foreground">
            {t('pegolotti.orders.26f1eebbefa8', 'No orders match these filters.')}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setQuery('')
              setNumber(undefined)
              setSupplier('all')
              setOrigin('all')
              setOnlyToReview(false)
              setDateRange({ from: undefined, to: undefined })
              setVisibleCount(pageSize)
            }}
          >
            {t('pegolotti.orders.8c9a509c4672', 'Clear filters')}
          </Button>
        </div>
      ) : (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {filtered.length.toLocaleString('fr-FR')}{' '}
            {filtered.length === 1
              ? t('pegolotti.orders.ef13cbde638c', 'order')
              : t('pegolotti.orders.54ba6d3de933', 'orders')}
          </p>
          <PegolottiOrders
            orders={visibleOrders}
            initialOrderId={focus?.id}
            supplierNames={supplierNames}
            onShowMore={
              filtered.length > visibleCount
                ? () => setVisibleCount((current) => current + pageSize)
                : undefined
            }
            {...invoiceActions}
          />
        </>
      )}
    </div>
  )
}
