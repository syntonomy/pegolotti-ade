import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  isPegolottiLiveSupplierId,
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import {
  summarizePurchaseHistory,
  summarizePurchaseReferencePrices
} from '../../../../shared/pegolotti-purchase-history-analysis'
import {
  isPegolottiPurchasePeriod,
  type PegolottiPurchasePeriod,
  type PegolottiPurchaseStatistic
} from '../../../../shared/pegolotti-purchase-statistics'
import { pegolottiRecordWithinDates } from '../../../../shared/pegolotti-price-record-filters'
import { PegolottiPurchaseHistoryChart } from './PegolottiPurchaseHistoryChart'
import { PegolottiPurchaseHistoryOrders } from './PegolottiPurchaseHistoryOrders'
import { PegolottiPurchaseHistorySummary } from './PegolottiPurchaseHistorySummary'
import { PegolottiPurchaseHistorySuppliers } from './PegolottiPurchaseHistorySuppliers'
import { RecordSelect } from './PegolottiRecordSelect'
import { purchaseHistoryPeriods } from './pegolotti-purchase-history-format'
import { formatPegolottiDateRange } from './pegolotti-format'
import {
  purchaseHistoryWindow,
  type PurchaseHistoryBucketSelection,
  type PurchaseHistoryRange
} from './pegolotti-purchase-history-series'

export type PurchaseHistoryApi = Pick<NonNullable<Window['api']['pegolotti']>, 'restaurantStore'>

const detailPeriods = [
  ...purchaseHistoryPeriods.slice(0, 3),
  ['year', '365 derniers jours'],
  ['all', 'Toutes les dates'],
  ['custom', 'Dates personnalisées']
] as const
type DetailPeriod = PegolottiPurchasePeriod | 'year' | 'custom'
const dayMs = 86_400_000
const iso = (date: number): string => new Date(date).toISOString().slice(0, 10)

function precedingRange(from: string, through: string): PurchaseHistoryRange {
  const first = Date.parse(from)
  const last = Date.parse(through)
  return { from: iso(first - (last - first) - dayMs), through: iso(first - dayMs) }
}

function PurchaseHistoryContents({
  article,
  profileId,
  suppliers,
  initialPeriod,
  initialSupplier,
  analysis
}: {
  article: PegolottiPurchaseStatistic
  profileId: string
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  initialPeriod: PegolottiPurchasePeriod
  initialSupplier?: PegolottiLiveSupplierId
  analysis: boolean
}) {
  const [period, setPeriod] = useState<DetailPeriod>(initialPeriod)
  const [supplier, setSupplier] = useState(initialSupplier)
  const [custom, setCustom] = useState<PurchaseHistoryRange>({ from: '', through: '' })
  const [tab, setTab] = useState('summary')
  const [bucket, setBucket] = useState<PurchaseHistoryBucketSelection | null>(null)
  const fromId = useId()
  const toId = useId()
  const ordersTab = useRef<HTMLButtonElement>(null)
  const standardPeriod = isPegolottiPurchasePeriod(period) ? period : 'all'
  const calendar = purchaseHistoryWindow(standardPeriod)
  const validCustom =
    /^\d{4}-\d{2}-\d{2}$/u.test(custom.from) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(custom.through) &&
    custom.from <= custom.through &&
    custom.through <= calendar.through
  const range = useMemo(() => {
    if (period === 'custom') {
      return validCustom ? custom : undefined
    }
    if (period === 'year') {
      return { from: iso(Date.parse(calendar.through) - 364 * dayMs), through: calendar.through }
    }
    if (calendar.from) {
      return { from: calendar.from, through: calendar.through }
    }
    return undefined
  }, [period, custom, validCustom, calendar.from, calendar.through])
  const ready = period !== 'custom' || validCustom
  const supplierOrders = useMemo(
    () =>
      supplier
        ? article.evidence.filter((order) => order.supplierId === supplier)
        : article.evidence,
    [article.evidence, supplier]
  )
  const orders = useMemo(
    () =>
      ready
        ? supplierOrders.filter((order) =>
            pegolottiRecordWithinDates(order.date, range?.from, range?.through)
          )
        : [],
    [ready, range, supplierOrders]
  )
  const summary = useMemo(
    () => (analysis ? summarizePurchaseHistory(orders) : null),
    [analysis, orders]
  )
  const prices = useMemo(
    () => (analysis && tab === 'suppliers' ? summarizePurchaseReferencePrices(orders) : []),
    [analysis, tab, orders]
  )
  const previous = useMemo(() => {
    if (!analysis || !range) {
      return undefined
    }
    const prior = precedingRange(range.from, range.through)
    return {
      ...prior,
      summary: summarizePurchaseHistory(
        supplierOrders.filter((order) =>
          pegolottiRecordWithinDates(order.date, prior.from, prior.through)
        )
      )
    }
  }, [analysis, range, supplierOrders])
  const supplierIds = new Set(article.evidence.map((order) => order.supplierId))
  if (initialSupplier) {
    supplierIds.add(initialSupplier)
  }
  const supplierOptions = [...supplierIds].map(
    (id) => [id, pegolottiSupplierName(id, suppliers)] as const
  )

  const chart = (
    <PegolottiPurchaseHistoryChart
      orders={orders}
      period={standardPeriod}
      unit={article.product.unit}
      range={range}
      selectedBucket={bucket}
      onSelectBucket={(selected) => {
        setBucket(selected)
        if (analysis && selected) {
          setTab('orders')
          ordersTab.current?.focus()
        }
      }}
    />
  )
  const orderTable = (
    <PegolottiPurchaseHistoryOrders
      key={JSON.stringify([period, range?.from, range?.through, supplier])}
      orders={orders}
      unit={article.product.unit}
      profileId={profileId}
      suppliers={suppliers}
      bucket={bucket}
      onClearBucket={() => setBucket(null)}
    />
  )

  return (
    <>
      <div className="space-y-2 rounded-lg border border-border bg-card p-3">
        <div className="grid items-end gap-2 sm:grid-cols-2">
          <RecordSelect
            label="Période"
            value={period}
            options={detailPeriods}
            onChange={(value) => {
              if (isPegolottiPurchasePeriod(value) || value === 'year' || value === 'custom') {
                setPeriod(value)
                setBucket(null)
              }
            }}
          />
          <RecordSelect
            label="Fournisseur"
            value={supplier ?? 'all'}
            options={[['all', 'Tous les fournisseurs'], ...supplierOptions]}
            onChange={(value) => {
              setSupplier(isPegolottiLiveSupplierId(value) ? value : undefined)
              setBucket(null)
            }}
          />
          {period === 'custom' && (
            <>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={fromId} className="text-xs text-muted-foreground">
                  Date de début
                </Label>
                <Input
                  id={fromId}
                  type="date"
                  value={custom.from}
                  max={custom.through || calendar.through}
                  onChange={(event) => {
                    setCustom({ ...custom, from: event.target.value })
                    setBucket(null)
                  }}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={toId} className="text-xs text-muted-foreground">
                  Date de fin
                </Label>
                <Input
                  id={toId}
                  type="date"
                  value={custom.through}
                  min={custom.from || undefined}
                  max={calendar.through}
                  onChange={(event) => {
                    setCustom({ ...custom, through: event.target.value })
                    setBucket(null)
                  }}
                />
              </div>
            </>
          )}
        </div>
        {range && (
          <p className="text-xs text-muted-foreground">
            {formatPegolottiDateRange(range.from, range.through)}
          </p>
        )}
        {!ready && (
          <p className="text-xs text-muted-foreground" role="status">
            Renseigne une date de début et une date de fin valides.
          </p>
        )}
      </div>
      {ready &&
        (orders.length ? (
          analysis && summary ? (
            <Tabs value={tab} onValueChange={setTab} className="gap-3">
              <TabsList
                aria-label="Vues de l’historique"
                variant="line"
                className="max-w-full border-b border-border"
              >
                <TabsTrigger value="summary">Synthèse</TabsTrigger>
                <TabsTrigger value="suppliers">Fournisseurs</TabsTrigger>
                <TabsTrigger value="orders" ref={ordersTab}>
                  Commandes
                </TabsTrigger>
              </TabsList>
              <TabsContent value="summary">
                <PegolottiPurchaseHistorySummary
                  summary={summary}
                  previous={previous}
                  unit={article.product.unit}
                  suppliers={suppliers}
                >
                  {chart}
                </PegolottiPurchaseHistorySummary>
              </TabsContent>
              <TabsContent value="suppliers">
                <PegolottiPurchaseHistorySuppliers
                  summary={summary}
                  prices={prices}
                  unit={article.product.unit}
                  suppliers={suppliers}
                />
              </TabsContent>
              <TabsContent value="orders">{orderTable}</TabsContent>
            </Tabs>
          ) : (
            <>
              {chart}
              {orderTable}
            </>
          )
        ) : (
          <p className="text-muted-foreground">
            Aucune commande ne correspond à cette période et à ce fournisseur.
          </p>
        ))}
    </>
  )
}

export function PegolottiStorePurchaseHistory({
  api,
  productId,
  profileId,
  suppliers,
  revision,
  period = 'all',
  supplierId,
  analysis = false
}: {
  api: PurchaseHistoryApi
  productId: string
  profileId: string
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  revision?: number
  period?: PegolottiPurchasePeriod
  supplierId?: PegolottiLiveSupplierId
  analysis?: boolean
}) {
  const [retry, setRetry] = useState(0)
  const request = JSON.stringify([profileId, productId, revision, retry])
  const [response, setResponse] = useState<{
    request: string
    products: PegolottiPurchaseStatistic[] | null
  }>()

  useEffect(() => {
    let current = true
    void api.restaurantStore.purchaseStatistics('all', { profileId, productId }).then(
      ({ products }) => current && setResponse({ request, products }),
      () => current && setResponse({ request, products: null })
    )
    return () => {
      current = false
    }
  }, [api.restaurantStore, productId, profileId, request])

  const result = response?.request === request ? response.products : undefined
  return (
    <section
      aria-label="Historique des commandes de l’article"
      className="@container/purchase-history min-w-0 space-y-3 text-sm"
    >
      {result === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive">
            Impossible de charger les commandes.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRetry((value) => value + 1)}
          >
            Réessayer
          </Button>
        </div>
      ) : result === undefined ? (
        <p role="status" className="text-muted-foreground">
          Chargement des commandes…
        </p>
      ) : !result[0] ? (
        <p className="text-muted-foreground">Aucune commande reliée à cet article.</p>
      ) : (
        <PurchaseHistoryContents
          key={JSON.stringify([profileId, productId, period, supplierId])}
          article={result[0]}
          profileId={profileId}
          suppliers={suppliers}
          initialPeriod={period}
          initialSupplier={supplierId}
          analysis={analysis}
        />
      )}
    </section>
  )
}
