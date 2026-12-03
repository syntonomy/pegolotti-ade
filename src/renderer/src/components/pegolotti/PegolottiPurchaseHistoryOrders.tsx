import { PurchaseReferenceMarkers, PurchaseOrderLines } from './PegolottiPurchaseOrderLines'
import { ArrowUpRight, ChevronDown, ChevronRight, Search } from 'lucide-react'
import { Fragment, useId, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAppStore } from '@/store'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type { PegolottiPurchaseEvidence } from '../../../../shared/pegolotti-purchase-statistics'
import {
  pegolottiRecordSearch,
  pegolottiRecordWithinDates
} from '../../../../shared/pegolotti-price-record-filters'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiDateRange
} from './pegolotti-format'
import { formatPurchaseQuantity, purchaseOrderCount } from './pegolotti-purchase-history-format'
import type { PurchaseHistoryBucketSelection } from './pegolotti-purchase-history-series'

import { useTranslate } from '@/i18n/use-translate'

const pageSize = 20

export function PegolottiPurchaseHistoryOrders({
  orders,
  unit,
  profileId,
  suppliers,
  bucket,
  onClearBucket
}: {
  orders: readonly PegolottiPurchaseEvidence[]
  unit: PegolottiStoreUnit
  profileId: string
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  bucket: PurchaseHistoryBucketSelection | null
  onClearBucket: () => void
}) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState<string | null>(null)
  const searchId = useId()
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const matches = pegolottiRecordSearch(query)
  const results = orders.filter(
    (order) =>
      (!bucket || pegolottiRecordWithinDates(order.date, bucket.from, bucket.through)) &&
      matches(
        order.orderReference,
        pegolottiSupplierName(order.supplierId, suppliers),
        ...order.labels,
        ...(order.lines ?? []).flatMap(({ name, reference }) => [name, reference])
      )
  )
  const visible = results.slice(0, visibleCount)

  return (
    <section
      className="min-w-0 space-y-3"
      aria-label={t('pegolotti.orders.d1594fc903a3', 'Item orders')}
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0 space-y-1.5 sm:max-w-sm sm:flex-1">
          <Label htmlFor={searchId} className="text-xs text-muted-foreground">
            {t('pegolotti.orders.73504ac585ae', 'Search for an order')}
          </Label>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              placeholder={t('pegolotti.orders.e4fca08811e9', 'Order, reference or description')}
              className="pl-9"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setVisibleCount(pageSize)
              }}
            />
          </div>
        </div>
        {bucket && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span>{formatPegolottiDateRange(bucket.from, bucket.through)}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onClearBucket()
                setVisibleCount(pageSize)
              }}
            >
              {t('pegolotti.orders.3617cce79e27', 'Entire selected period')}
            </Button>
          </div>
        )}
      </div>
      {visible.length ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="font-medium">{purchaseOrderCount(results.length)}</p>
            {visible.some((order) => order.lines?.some((line) => !line.defaultReference)) && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'pegolotti.orders.afe7578c2189',
                  'The default purchase reference at the time is unknown for some orders.'
                )}
              </p>
            )}
          </div>
          <div className="scrollbar-sleek overflow-x-auto rounded-lg border border-border">
            <table
              aria-label={t('pegolotti.orders.d1594fc903a3', 'Item orders')}
              className="w-full text-left text-sm"
            >
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('pegolotti.orders.bc8eb4dacb3d', 'Date')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('pegolotti.orders.5dc96eac63ca', 'Supplier and reference')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('pegolotti.orders.37ba2e342f13', 'Order')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t('pegolotti.orders.624df7ee5b06', 'Store quantity')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                    {t('pegolotti.orders.37f1a32cab32', 'Amount excluding tax')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visible.map((order) => {
                  const expanded = opened === order.id
                  const Chevron = expanded ? ChevronDown : ChevronRight
                  return (
                    <Fragment key={order.id}>
                      <tr className="align-top">
                        <td className="px-3 py-2 whitespace-nowrap">
                          {order.date ? (
                            <time dateTime={order.date}>
                              {formatPegolottiDate(order.date.slice(0, 10))}
                            </time>
                          ) : (
                            t('pegolotti.orders.2f770b9938aa', 'Unknown date')
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium">
                            {pegolottiSupplierName(order.supplierId, suppliers)}
                          </p>
                          {!!order.lines?.length && (
                            <ul
                              className="mt-1 space-y-1.5"
                              aria-label={t(
                                'pegolotti.orders.5cb3ba627869',
                                'Purchased references'
                              )}
                            >
                              {order.lines.map((line) => (
                                <li key={line.lineNumber} className="space-y-1">
                                  <p className="text-xs text-muted-foreground wrap-anywhere">
                                    {line.reference
                                      ? t('pegolotti.orders.f0e22c7b47bb', 'Ref. {{value0}}', {
                                          value0: line.reference
                                        })
                                      : line.name}
                                  </p>
                                  <PurchaseReferenceMarkers line={line} />
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="link"
                            className="h-auto max-w-full px-0 text-left wrap-anywhere whitespace-normal"
                            onClick={() => {
                              const state = useAppStore.getState()
                              if (
                                state.activeOrcaProfileId === profileId &&
                                !state.orcaProfileSwitching
                              ) {
                                requestPegolottiNavigation({
                                  destination: 'orders',
                                  supplierId: order.supplierId,
                                  orderFocus: { profileId, id: order.orderId }
                                })
                              }
                            }}
                          >
                            {order.orderReference ??
                              t('pegolotti.orders.e7534cb3399e', 'View order')}
                            <ArrowUpRight aria-hidden="true" />
                          </Button>
                          {order.orderProvenance === 'reconstructed' && (
                            <p className="text-xs text-muted-foreground">
                              {t('pegolotti.orders.a608b402d5d4', 'Reconstructed')}
                            </p>
                          )}
                          {!!order.lines?.length && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              aria-expanded={expanded}
                              className="-ml-1"
                              onClick={() => setOpened(expanded ? null : order.id)}
                            >
                              <Chevron aria-hidden="true" />
                              {expanded
                                ? t('pegolotti.orders.58fc6804b998', 'Hide lines')
                                : t('pegolotti.orders.a34bdbb7452f', 'Show lines')}
                            </Button>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                          {order.quantity === null
                            ? '—'
                            : formatPurchaseQuantity(order.quantity, unit)}
                          {order.quantity !== null &&
                            order.lines?.some((line) => line.storeQuantity === null) && (
                              <p className="text-xs text-muted-foreground">
                                {t('pegolotti.orders.28266c5df9e1', 'Partial')}
                              </p>
                            )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                          {order.amountHtCents === null
                            ? '—'
                            : formatPegolottiAmount(order.amountHtCents)}
                          {order.amountHtCents !== null &&
                            order.lines?.some((line) => line.amountHtCents === null) && (
                              <p className="text-xs text-muted-foreground">
                                {t('pegolotti.orders.4a9d882f79ca', 'Partial')}
                              </p>
                            )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-muted/30">
                          <td colSpan={5} className="px-3 py-1">
                            <PurchaseOrderLines order={order} unit={unit} suppliers={suppliers} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          {results.length > visible.length && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setVisibleCount((count) => count + pageSize)}
            >
              {t('pegolotti.orders.c73151bb8469', 'Show more orders')}
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.orders.bdb334aa9811', 'No orders match this selection.')}
        </p>
      )}
    </section>
  )
}
