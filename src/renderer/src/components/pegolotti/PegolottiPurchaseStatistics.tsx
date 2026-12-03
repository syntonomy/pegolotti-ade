import { ChartColumn, Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { pegolottiRecordSearch } from '../../../../shared/pegolotti-price-record-filters'
import {
  isPegolottiPurchasePeriod,
  type PegolottiPurchasePeriod,
  type PegolottiPurchaseStatisticsApi,
  type PegolottiPurchaseStatistics as Statistics
} from '../../../../shared/pegolotti-purchase-statistics'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import {
  PegolottiPurchaseComparison,
  PegolottiPurchaseOverview
} from './PegolottiPurchaseComparison'
import { RecordSelect } from './PegolottiRecordSelect'
import {
  PegolottiStorePurchaseHistory,
  type PurchaseHistoryApi
} from './PegolottiStorePurchaseHistory'
import { purchaseHistoryPeriods } from './pegolotti-purchase-history-format'
import { pegolottiSelectedSupplierId } from './pegolotti-record-filters'
import { usePegolottiSupplierDirectory } from './use-pegolotti-supplier-directory'
import { useTranslate } from '@/i18n/use-translate'

const rankings = [
  ['frequency', 'Nombre de commandes'],
  ['amount', 'Montant HT documenté'],
  ['kg', 'Quantité en kg'],
  ['l', 'Quantité en litres'],
  ['piece', 'Quantité en pièces']
] as const
type Ranking = (typeof rankings)[number][0]
const pageSize = 40

type Api = PegolottiPurchaseStatisticsApi &
  PurchaseHistoryApi &
  Parameters<typeof usePegolottiSupplierDirectory>[0]

function rankedProducts(products: Statistics['products'], ranking: Ranking) {
  if (ranking === 'frequency') {
    return products
  }
  if (ranking === 'amount') {
    return products.toSorted((a, b) => (b.amountHtCents ?? -1) - (a.amountHtCents ?? -1))
  }
  return products
    .filter((row) => row.product.unit === ranking)
    .toSorted((a, b) => (b.quantity ?? -1) - (a.quantity ?? -1))
}

export function PegolottiPurchaseStatistics({
  api,
  profileId
}: {
  api: Api
  profileId: string
}): React.JSX.Element {
  const t = useTranslate()
  const suppliers = usePegolottiSupplierDirectory(api)
  const searchId = useId()
  const [period, setPeriod] = useState<PegolottiPurchasePeriod>('30')
  const [supplierId, setSupplierId] = useState<PegolottiLiveSupplierId>()
  const [ranking, setRanking] = useState<Ranking>('frequency')
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const [response, setResponse] = useState<{
    period: PegolottiPurchasePeriod
    supplierId?: PegolottiLiveSupplierId
    data: Statistics | null
  }>()
  const [retry, setRetry] = useState(0)
  const [detail, setDetail] = useState<{
    product: PegolottiStoreProduct
    trigger: HTMLButtonElement
  } | null>(null)

  useEffect(() => {
    let active = true
    void api.purchaseStatistics(profileId, period, supplierId).then(
      (data) => active && setResponse({ period, supplierId, data }),
      () => active && setResponse({ period, supplierId, data: null })
    )
    return () => {
      active = false
    }
  }, [api, period, supplierId, profileId, retry])

  const current =
    response?.period === period && response.supplierId === supplierId ? response : null
  const data = current?.data
  const matches = pegolottiRecordSearch(query)
  const products = rankedProducts(data?.products ?? [], ranking).filter(({ product }) =>
    matches(product.name)
  )
  const visible = products.slice(0, visibleCount)
  const showNotes = visible.some(
    (row) =>
      row.quantityUnknown > 0 ||
      row.amountHtUnknown > 0 ||
      row.quantity === null ||
      row.amountHtCents === null
  )

  return (
    <PegolottiPage>
      <PegolottiPageHeader
        title={t('pegolotti.desktop.89b9788a7846', 'Purchase statistics')}
        icon={ChartColumn}
      />
      <PegolottiPageContent className="space-y-4">
        <div className="grid items-end gap-3 rounded-xl border border-border bg-card p-4 @lg/pego:grid-cols-2 @3xl/pego:grid-cols-[1.5fr_1fr_1fr_1fr]">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={searchId} className="text-xs text-muted-foreground">
              {t('pegolotti.desktop.2242cc87432a', 'Search')}
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id={searchId}
                type="search"
                placeholder={t('pegolotti.desktop.28f14840ed59', 'Item name')}
                value={query}
                className="pl-9"
                onChange={(event) => {
                  setQuery(event.target.value)
                  setVisibleCount(pageSize)
                }}
              />
            </div>
          </div>
          <RecordSelect
            label={t('pegolotti.desktop.ef50be5cea33', 'Supplier')}
            value={supplierId ?? 'all'}
            options={[
              ['all', 'Tous les fournisseurs'],
              ...suppliers.map(({ id, name }) => [id, name] as const)
            ]}
            onChange={(value) => {
              setSupplierId(pegolottiSelectedSupplierId(value))
              setVisibleCount(pageSize)
            }}
          />
          <RecordSelect
            label={t('pegolotti.desktop.d1c653bc0573', 'Period')}
            options={purchaseHistoryPeriods}
            value={period}
            onChange={(value) => {
              if (isPegolottiPurchasePeriod(value)) {
                setPeriod(value)
                setVisibleCount(pageSize)
              }
            }}
          />
          <RecordSelect
            label={t('pegolotti.desktop.ceccbe6e940f', 'Ranking')}
            options={rankings}
            value={ranking}
            onChange={(value) => {
              const choice = rankings.find(([key]) => key === value)
              if (choice) {
                setRanking(choice[0])
                setVisibleCount(pageSize)
              }
            }}
          />
        </div>
        {!current ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('pegolotti.desktop.0790dbc156d3', 'Loading orders…')}
          </p>
        ) : !data ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-destructive">
              {t('pegolotti.desktop.8dfc1e0978b3', 'Statistics could not be loaded.')}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setResponse(undefined)
                setRetry((value) => value + 1)
              }}
            >
              {t('pegolotti.desktop.6d7745605a5b', 'Retry')}
            </Button>
          </div>
        ) : (
          <>
            <PegolottiPurchaseOverview data={data} />
            {products.length > 0 ? (
              <>
                <PegolottiPurchaseComparison
                  products={visible}
                  onOpen={(product, trigger) => setDetail({ product, trigger })}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    {visible.length < products.length &&
                      t('pegolotti.desktop.d67ac37eb2b0', '{{value0}} out of ', {
                        value0: visible.length.toLocaleString('fr-FR')
                      })}
                    {products.length.toLocaleString('fr-FR')}{' '}
                    {products.length === 1
                      ? t('pegolotti.desktop.01e76b37b9f3', 'item')
                      : t('pegolotti.desktop.d07e862224ee', 'items')}
                  </p>
                  {visible.length < products.length && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setVisibleCount((count) => count + pageSize)}
                    >
                      {t('pegolotti.desktop.bcd231c4144a', 'Show more items')}
                    </Button>
                  )}
                </div>
                {showNotes && (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'pegolotti.desktop.09359307fe31',
                      'Partial values cover the completed lines. A dash indicates an unknown quantity or amount.'
                    )}
                  </p>
                )}
              </>
            ) : (
              <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                {data.products.length
                  ? t('pegolotti.desktop.d817d00bb6b4', 'No items match the filters.')
                  : t(
                      'pegolotti.desktop.93f28bad0b20',
                      'No orders in this period are linked to a store item.'
                    )}
              </p>
            )}
          </>
        )}
      </PegolottiPageContent>
      {detail && (
        <PegolottiDetailDialog
          scrollable
          className="sm:max-w-5xl"
          onClose={() => setDetail(null)}
          onCloseAutoFocus={(event) => {
            if (detail.trigger.isConnected) {
              event.preventDefault()
              detail.trigger.focus()
            }
          }}
        >
          <DialogHeader className="border-b border-border pr-7 pb-3 text-left">
            <DialogTitle>{t('pegolotti.desktop.97f04e3b8d1d', 'Order history')}</DialogTitle>
            <DialogDescription className="wrap-anywhere">{detail.product.name}</DialogDescription>
          </DialogHeader>
          <PegolottiStorePurchaseHistory
            analysis
            api={api}
            profileId={profileId}
            productId={detail.product.id}
            period={period}
            supplierId={supplierId}
            suppliers={suppliers}
          />
        </PegolottiDetailDialog>
      )}
    </PegolottiPage>
  )
}
