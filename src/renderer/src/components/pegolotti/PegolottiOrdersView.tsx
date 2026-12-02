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
            Rechercher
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
              placeholder="Numéro de commande ou article"
              className="pl-9"
              onChange={(event) => {
                setQuery(event.target.value)
                setVisibleCount(pageSize)
              }}
            />
          </div>
        </div>
        <RecordSelect
          label="Fournisseur"
          value={supplier}
          options={[['all', 'Tous les fournisseurs'], ...Array.from(supplierNames)]}
          onChange={(selected) => {
            setSupplier(selected)
            setVisibleCount(pageSize)
          }}
        />
        <RecordSelect
          label="Source"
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
            Articles à rapprocher · {ordersToReview.length.toLocaleString('fr-FR')}{' '}
            {ordersToReview.length === 1 ? 'commande' : 'commandes'}
          </Button>
          {period && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={`Effacer la période ${period}`}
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
              aria-label={`Effacer le numéro exact ${number}`}
              onClick={() => {
                setNumber(undefined)
                setVisibleCount(pageSize)
              }}
            >
              <span className="min-w-0 truncate">N° {number}</span> <X aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      {missingFocusedOrder && (
        <p role="status" className="text-sm text-muted-foreground">
          Cette commande n’est plus disponible dans ce profil.
        </p>
      )}
      {filteredOut ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <p role="status" className="text-sm text-muted-foreground">
            Aucune commande ne correspond à ces filtres.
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
            Effacer les filtres
          </Button>
        </div>
      ) : (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {filtered.length.toLocaleString('fr-FR')}{' '}
            {filtered.length === 1 ? 'commande' : 'commandes'}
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
