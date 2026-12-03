import { type OrderAssistant, OrderLines, quantityFormat } from './PegolottiOrderLines'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { countOrderLinesToReview } from '../../../../shared/pegolotti-order-chat'
import {
  isPegolottiLiveSupplierId,
  type PegolottiOrder,
  type PegolottiSupplierId
} from '../../../../shared/pegolotti'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiInvoiceProductProcessing } from './PegolottiInvoiceProductProcessing'
import {
  PegolottiOrderInvoiceAttachments,
  type OrderInvoiceActions
} from './PegolottiOrderInvoiceAttachments'
import { PegolottiPortalOrderCaseQueue } from './PegolottiProductOrderCaseQueue'
import { useTranslate } from '@/i18n/use-translate'

function orderTabId(order: PegolottiOrder): string {
  return `${order.supplierId}:${order.id}`
}

function orderListDate(order: PegolottiOrder): string | null | undefined {
  return order.orderedOn ?? (order.source === 'invoice' ? order.sourceInvoiceIssuedOn : undefined)
}

export { countOrderLinesToReview }

function OrderDetail({
  order,
  supplierName,
  assistant,
  ...invoiceActions
}: OrderInvoiceActions & {
  order: PegolottiOrder
  supplierName?: string
  assistant?: OrderAssistant
}): React.JSX.Element {
  const t = useTranslate()
  const sourceInvoice = order.source === 'invoice'
  return (
    <Card className="min-w-0 gap-0 border-border py-0 shadow-xs">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-border p-4 @md/pego:p-5">
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-lg font-semibold break-words">{order.reference}</h2>
          <p className="text-sm text-muted-foreground">
            {[
              supplierName,
              sourceInvoice
                ? 'Reconstituée depuis une facture'
                : order.source === 'portal'
                  ? 'Commande du portail'
                  : undefined
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {order.orderedOn && (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.orders.348f1ad61791', 'Order on')}{' '}
              <time dateTime={order.orderedOn}>{formatPegolottiDate(order.orderedOn)}</time>
            </p>
          )}
          {sourceInvoice &&
            order.sourceInvoiceIssuedOn &&
            order.sourceInvoiceIssuedOn !== order.orderedOn && (
              <p className="text-xs text-muted-foreground">
                {t('pegolotti.orders.56b20e469639', 'Invoice on')}{' '}
                <time dateTime={order.sourceInvoiceIssuedOn}>
                  {formatPegolottiDate(order.sourceInvoiceIssuedOn)}
                </time>
              </p>
            )}
          <div className="flex flex-wrap gap-1.5 empty:hidden">
            {order.status && <Badge variant="outline">{order.status}</Badge>}
            {sourceInvoice && order.reconstructionStatus === 'partial' && (
              <Badge variant="warning">
                {t('pegolotti.orders.e8d95885d03a', 'Partial reading')}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.orders.4f23882e63ba', 'Total')}
            </p>
            <p className="font-semibold tabular-nums">
              {order.totalCents === null
                ? t('pegolotti.orders.24e4fecdb413', 'Not provided')
                : formatPegolottiAmount(order.totalCents)}
            </p>
          </div>
          {assistant && isPegolottiLiveSupplierId(order.supplierId) && (
            <PegolottiAgentButton
              key={orderTabId(order)}
              name="Question à l’Agent Commandes"
              iconOnly
              prepare={assistant.prepare}
              onOpened={assistant.onOpened}
              draft={{
                text: `Peux-tu m’expliquer la commande « ${order.reference} »${supplierName ? ` de ${supplierName}` : ''} ?`,
                context: `Consulte la commande exacte avec consulter_commandes_fournisseur et ${JSON.stringify({ fournisseur: order.supplierId, commande: order.id })}.`
              }}
            />
          )}
        </div>
      </header>
      <PegolottiOrderInvoiceAttachments
        order={order}
        className="border-b border-border px-4 py-3"
        {...invoiceActions}
      />
      {sourceInvoice &&
        order.detailsStatus === 'available' &&
        isPegolottiLiveSupplierId(order.supplierId) && (
          <PegolottiInvoiceProductProcessing
            supplierId={order.supplierId}
            document={{ kind: 'order', id: order.id }}
          />
        )}
      {order.source === 'portal' &&
        order.detailsStatus === 'available' &&
        isPegolottiLiveSupplierId(order.supplierId) &&
        countOrderLinesToReview(order) > 0 && (
          <PegolottiPortalOrderCaseQueue
            order={{ supplierId: order.supplierId, orderId: order.id }}
            onExamOpened={assistant?.onOpened}
          />
        )}
      {order.lines.length > 0 && (
        <h3 className="px-4 pt-4 pb-1 text-sm font-semibold">
          {t('pegolotti.orders.5f71fe5cb147', 'Ordered items')}
        </h3>
      )}
      <OrderLines
        order={order}
        openingInvoice={invoiceActions.openingInvoice}
        onOpenInvoice={invoiceActions.onOpenInvoice}
      />
    </Card>
  )
}

export function PegolottiOrders({
  orders,
  supplierNames,
  initialOrderId,
  onShowMore,
  assistant,
  ...invoiceActions
}: OrderInvoiceActions & {
  orders: PegolottiOrder[]
  supplierNames: ReadonlyMap<PegolottiSupplierId, string>
  initialOrderId?: string
  onShowMore?: () => void
  assistant?: OrderAssistant
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedId, setSelectedId] = useState<string>()
  const selected =
    orders.find((order) => orderTabId(order) === selectedId) ??
    orders.find((order) => order.id === initialOrderId) ??
    orders[0]
  if (!selected) {
    return (
      <Card size="sm" className="p-4">
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.orders.065cf233592b', 'No orders saved yet.')}
        </p>
      </Card>
    )
  }
  const activeId = orderTabId(selected)
  return (
    <Tabs
      orientation="vertical"
      value={activeId}
      onValueChange={setSelectedId}
      className="grid items-start gap-4 @3xl/pego:grid-cols-[minmax(16rem,21rem)_minmax(0,1fr)]"
    >
      <Card size="list" className="min-w-0 gap-1 p-1 shadow-xs @3xl/pego:sticky @3xl/pego:top-2">
        <div className="scrollbar-sleek max-h-56 overflow-x-hidden overflow-y-auto @3xl/pego:max-h-[min(42rem,66vh)]">
          <TabsList
            aria-label={t('pegolotti.orders.7eb670fb7ca6', 'Choose an order')}
            className="w-full items-stretch gap-1 rounded-none bg-transparent p-1"
          >
            {orders.map((order) => {
              const id = orderTabId(order)
              const date = orderListDate(order)
              const toReview = countOrderLinesToReview(order)
              return (
                <TabsTrigger
                  key={id}
                  value={id}
                  data-current={id === activeId}
                  className="h-auto min-h-14 justify-start gap-2 px-2.5 py-2 text-left text-foreground hover:bg-accent data-[state=active]:border-border data-[state=active]:bg-accent dark:data-[state=active]:border-border dark:data-[state=active]:bg-accent"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{order.reference}</span>
                    <span className="block truncate text-xs font-normal text-muted-foreground">
                      {supplierNames.get(order.supplierId)}
                      {date && (
                        <>
                          {' '}
                          · <time dateTime={date}>{formatPegolottiDate(date)}</time>
                        </>
                      )}
                    </span>
                    {toReview > 0 && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {quantityFormat.format(toReview)}{' '}
                        {t('pegolotti.orders.a5af95c30990', 'to match')}
                      </span>
                    )}
                  </span>
                  {order.totalCents !== null && (
                    <span className="text-xs tabular-nums">
                      {formatPegolottiAmount(order.totalCents)}
                    </span>
                  )}
                  <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </TabsTrigger>
              )
            })}
          </TabsList>
        </div>
        {onShowMore && (
          <Button type="button" size="sm" variant="ghost" onClick={onShowMore}>
            {t('pegolotti.orders.5e9d9085d80a', 'Show more orders')}
          </Button>
        )}
      </Card>
      {orders.map((order) => {
        const id = orderTabId(order)
        return (
          <TabsContent key={id} value={id} className="min-w-0">
            {id === activeId && (
              <OrderDetail
                order={order}
                supplierName={supplierNames.get(order.supplierId)}
                assistant={assistant}
                {...invoiceActions}
              />
            )}
          </TabsContent>
        )
      })}
    </Tabs>
  )
}
