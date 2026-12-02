import { ArrowRight, ClipboardList } from 'lucide-react'
import { useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { PegolottiInvoicePreview } from '@/components/pegolotti/PegolottiInvoicePreview'
import { PegolottiOrderInvoiceAttachments } from '@/components/pegolotti/PegolottiOrderInvoiceAttachments'
import { formatPegolottiAmount, formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import { usePegolottiInvoiceOpening } from '@/components/pegolotti/use-pegolotti-invoice-opening'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { PEGOLOTTI_CHAT_LIST_LIMIT } from './native-chat-pegolotti-supplier-results'

export function NativeChatPegolottiOrdersCard({
  result,
  api
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'orders' }>
  api: Pick<NonNullable<Window['api']['pegolotti']>, 'readInvoicePdf'>
}): React.JSX.Element {
  const owner = useNativeChatVisualOwner()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const canNavigate = Boolean(
    profileId && !switching && (!result.profileId || result.profileId === profileId)
  )
  const canReadDocuments = canNavigate && !!result.profileId && owner?.target.kind === 'local'
  const {
    openInvoice,
    openingInvoice,
    invoicePreview,
    orderInvoiceError,
    closeInvoicePreview,
    restoreInvoiceFocus
  } = usePegolottiInvoiceOpening(api)
  const { supplierId, orders, total, filters } = result
  const [showAll, setShowAll] = useState(false)
  const visibleOrders = showAll ? orders : orders.slice(0, PEGOLOTTI_CHAT_LIST_LIMIT)

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3 [.border-b]:pb-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <ClipboardList aria-hidden="true" className="size-4" />
        </span>
        <h2 className="min-w-0 text-sm font-semibold">Commandes · {result.supplierName}</h2>
      </CardHeader>
      <CardContent className="space-y-2 px-4 py-3">
        {!visibleOrders.length ? (
          <p className="text-sm text-muted-foreground">Aucune commande trouvée.</p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Commandes enregistrées">
            {visibleOrders.map((order) => {
              const date = order.orderedOn ?? order.sourceInvoiceIssuedOn
              return (
                <li
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium break-all">{order.reference}</p>
                    <p className="text-xs text-muted-foreground">
                      {order.source === 'invoice'
                        ? 'Reconstituée depuis une facture'
                        : order.source === 'portal'
                          ? 'Commande du portail'
                          : 'Origine non renseignée'}
                      {date && (
                        <>
                          {' '}
                          · <time dateTime={date}>{formatPegolottiDate(date)}</time>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {order.totalCents !== null && (
                      <span className="text-xs tabular-nums">
                        {formatPegolottiAmount(order.totalCents)}
                      </span>
                    )}
                    {canNavigate && profileId && (
                      <Button
                        variant="outline"
                        size="xs"
                        aria-label={`Ouvrir la commande ${order.reference}`}
                        onClick={() =>
                          requestPegolottiNavigation({
                            destination: 'orders',
                            supplierId,
                            filters,
                            orderFocus: { id: order.id, profileId }
                          })
                        }
                      >
                        Ouvrir <ArrowRight aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  {canReadDocuments && (
                    <PegolottiOrderInvoiceAttachments
                      order={{ ...order, supplierId }}
                      className="basis-full"
                      openingInvoice={openingInvoice}
                      orderInvoiceError={orderInvoiceError}
                      onOpenInvoice={(invoiceId) => {
                        const state = useAppStore.getState()
                        if (
                          !state.orcaProfileSwitching &&
                          state.activeOrcaProfileId === result.profileId
                        ) {
                          void openInvoice(invoiceId, 'order', undefined, supplierId)
                        }
                      }}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {orders.length > PEGOLOTTI_CHAT_LIST_LIMIT && (
            <Button
              variant="outline"
              size="xs"
              aria-expanded={showAll}
              onClick={() => setShowAll((expanded) => !expanded)}
            >
              {showAll ? 'Afficher moins' : `Afficher ${orders.length} commandes`}
            </Button>
          )}
          {canNavigate && total > orders.length && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                requestPegolottiNavigation({ destination: 'orders', supplierId, filters })
              }
            >
              Voir les {total.toLocaleString('fr-FR')} commandes <ArrowRight aria-hidden="true" />
            </Button>
          )}
        </div>
      </CardContent>
      <PegolottiInvoicePreview
        invoice={invoicePreview}
        title="Facture PDF"
        api={{}}
        onClose={closeInvoicePreview}
        onRestoreFocus={restoreInvoiceFocus}
      />
    </Card>
  )
}
