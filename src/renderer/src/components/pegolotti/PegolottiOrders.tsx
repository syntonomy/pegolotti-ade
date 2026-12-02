import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { countOrderLinesToReview } from '../../../../shared/pegolotti-order-chat'
import {
  isPegolottiLiveSupplierId,
  type PegolottiOrder,
  type PegolottiOrderLine,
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

const quantityFormat = new Intl.NumberFormat('fr-FR')
const unitPriceFormat = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 6
})

type OrderAssistant = { prepare: () => Promise<Bot>; onOpened: () => void }

function formatOrderUnitPrice({
  unitPriceCents,
  unitPriceDecimal,
  taxBasis
}: PegolottiOrderLine): string {
  if (unitPriceDecimal === undefined && unitPriceCents === null) {
    return '—'
  }
  const amount =
    unitPriceDecimal !== undefined
      ? unitPriceFormat.format(Number(unitPriceDecimal))
      : formatPegolottiAmount(unitPriceCents!)
  return taxBasis ? `${amount} ${taxBasis}` : amount
}

function OrderLines({
  order,
  openingInvoice,
  onOpenInvoice
}: Omit<OrderInvoiceActions, 'orderInvoiceError'> & { order: PegolottiOrder }): React.JSX.Element {
  const { supplierId } = order
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switchingProfile = useAppStore((state) => state.orcaProfileSwitching)
  const invoiceId = order.source === 'invoice' ? order.sourceInvoiceId : undefined
  if (!order.lines.length) {
    return (
      <p className="px-4 py-3 text-sm text-muted-foreground">
        {order.detailsStatus === 'unavailable'
          ? 'Le détail des articles est indisponible.'
          : 'Aucun article enregistré pour cette commande.'}
      </p>
    )
  }
  return (
    <div className="scrollbar-sleek overflow-x-auto">
      <table className="w-full whitespace-nowrap text-left text-sm" aria-label="Articles commandés">
        <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Article
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Qté
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Prix unitaire
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Montant
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {order.lines.map((line, index) => {
            const match = line.catalogueMatch
            const storeLink = line.storeLink
            const page = line.sourceInvoicePage
            return (
              <tr key={index}>
                <th scope="row" className="px-4 py-2 whitespace-normal font-medium">
                  {line.name}
                  {line.reference && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      Réf. {line.reference}
                    </span>
                  )}
                  {storeLink?.kind === 'non-merchandise' ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      Frais ou service
                    </span>
                  ) : match?.status === 'matched' && isPegolottiLiveSupplierId(supplierId) ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-0 py-0 text-xs"
                      aria-label={`Voir ${match.productName} dans le catalogue`}
                      onClick={() =>
                        requestPegolottiNavigation({
                          destination: 'catalogue',
                          supplierId,
                          productId: match.productId
                        })
                      }
                    >
                      Voir dans Catalogue
                    </Button>
                  ) : (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {match?.status === 'ambiguous'
                        ? 'Plusieurs références possibles'
                        : 'Référence à rapprocher'}
                    </span>
                  )}
                  {storeLink?.kind === 'article' && profileId && !switchingProfile && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="ml-3 h-auto px-0 py-0 text-xs"
                      aria-label={`Voir ${storeLink.productName} dans Mon magasin`}
                      onClick={() =>
                        requestPegolottiNavigation({
                          destination: 'store',
                          focus: { profileId, productId: storeLink.productId }
                        })
                      }
                    >
                      Voir dans Mon magasin
                    </Button>
                  )}
                  {invoiceId && page && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-0 py-0 text-xs"
                      aria-label={`Ouvrir la page ${page} du PDF pour ${line.name}`}
                      aria-disabled={openingInvoice !== null}
                      onClick={
                        openingInvoice === null
                          ? () => onOpenInvoice(invoiceId, page, supplierId)
                          : undefined
                      }
                    >
                      PDF · page {page}
                    </Button>
                  )}
                </th>
                <td className="px-4 py-2 text-right tabular-nums">
                  {line.quantity === null
                    ? '—'
                    : [quantityFormat.format(line.quantity), line.billingUnit]
                        .filter(Boolean)
                        .join(' ')}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatOrderUnitPrice(line)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {line.totalCents === null ? '—' : formatPegolottiAmount(line.totalCents)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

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
              Commande du{' '}
              <time dateTime={order.orderedOn}>{formatPegolottiDate(order.orderedOn)}</time>
            </p>
          )}
          {sourceInvoice &&
            order.sourceInvoiceIssuedOn &&
            order.sourceInvoiceIssuedOn !== order.orderedOn && (
              <p className="text-xs text-muted-foreground">
                Facture du{' '}
                <time dateTime={order.sourceInvoiceIssuedOn}>
                  {formatPegolottiDate(order.sourceInvoiceIssuedOn)}
                </time>
              </p>
            )}
          <div className="flex flex-wrap gap-1.5 empty:hidden">
            {order.status && <Badge variant="outline">{order.status}</Badge>}
            {sourceInvoice && order.reconstructionStatus === 'partial' && (
              <Badge variant="warning">Lecture partielle</Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Total</p>
            <p className="font-semibold tabular-nums">
              {order.totalCents === null
                ? 'Non renseigné'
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
        <h3 className="px-4 pt-4 pb-1 text-sm font-semibold">Articles commandés</h3>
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
  const [selectedId, setSelectedId] = useState<string>()
  const selected =
    orders.find((order) => orderTabId(order) === selectedId) ??
    orders.find((order) => order.id === initialOrderId) ??
    orders[0]
  if (!selected) {
    return (
      <Card size="sm" className="p-4">
        <p className="text-sm text-muted-foreground">Aucune commande enregistrée pour le moment.</p>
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
            aria-label="Choisir une commande"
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
                        {quantityFormat.format(toReview)} à rapprocher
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
            Afficher plus de commandes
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
