import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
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
import { pegolottiSelectedSupplierId } from './pegolotti-record-filters'
import { formatPegolottiDateRange } from './pegolotti-format'
import {
  purchaseHistoryWindow,
  type PurchaseHistoryBucketSelection,
  type PurchaseHistoryRange
} from './pegolotti-purchase-history-series'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
            label={t('pegolotti.desktop.d5cb881761df', 'Period')}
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
            label={t('pegolotti.desktop.f0c3c57fc38e', 'Supplier')}
            value={supplier ?? 'all'}
            options={[['all', 'Tous les fournisseurs'], ...supplierOptions]}
            onChange={(value) => {
              setSupplier(pegolottiSelectedSupplierId(value))
              setBucket(null)
            }}
          />
          {period === 'custom' && (
            <>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={fromId} className="text-xs text-muted-foreground">
                  {t('pegolotti.desktop.62361ceb23a9', 'Start date')}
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
                  {t('pegolotti.desktop.5e4471bd214c', 'End date')}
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
            {t('pegolotti.desktop.2753e9261298', 'Enter valid start and end dates.')}
          </p>
        )}
      </div>
      {ready &&
        (orders.length ? (
          analysis && summary ? (
            <Tabs value={tab} onValueChange={setTab} className="gap-3">
              <TabsList
                aria-label={t('pegolotti.desktop.41d085dc3c13', 'History views')}
                variant="line"
                className="max-w-full border-b border-border"
              >
                <TabsTrigger value="summary">
                  {t('pegolotti.desktop.c3ca2507f734', 'Summary')}
                </TabsTrigger>
                <TabsTrigger value="suppliers">
                  {t('pegolotti.desktop.9523ffd26a59', 'Suppliers')}
                </TabsTrigger>
                <TabsTrigger value="orders" ref={ordersTab}>
                  {t('pegolotti.desktop.6dfdcd88542e', 'Orders')}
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
            {t('pegolotti.desktop.9f227bbff161', 'No orders match this period and supplier.')}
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
  const t = useTranslate()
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
      aria-label={t('pegolotti.desktop.adf292160014', 'Item order history')}
      className="@container/purchase-history min-w-0 space-y-3 text-sm"
    >
      {result === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive">
            {t('pegolotti.desktop.3745c08b1195', 'Could not load orders.')}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRetry((value) => value + 1)}
          >
            {t('pegolotti.desktop.8304626bce25', 'Retry')}
          </Button>
        </div>
      ) : result === undefined ? (
        <p role="status" className="text-muted-foreground">
          {t('pegolotti.desktop.3c5750ff3142', 'Loading orders…')}
        </p>
      ) : !result[0] ? (
        <p className="text-muted-foreground">
          {t('pegolotti.desktop.38afa2aa1bf7', 'No orders linked to this item.')}
        </p>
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
