import { cn } from '@/lib/class-names'
import type { PegolottiOrder, PegolottiSupplierId } from '../../../../shared/pegolotti'
import { PegolottiInvoicePdfButton } from './PegolottiInvoicePdfButton'
import type { OrderInvoiceError } from './use-pegolotti-invoice-opening'

export type OrderInvoiceActions = {
  openingInvoice: string | null
  orderInvoiceError: OrderInvoiceError | null
  onOpenInvoice: (
    invoiceId: string,
    page: number | undefined,
    supplierId: PegolottiSupplierId
  ) => void
}

export function PegolottiOrderInvoiceAttachments({
  order,
  openingInvoice,
  orderInvoiceError,
  onOpenInvoice,
  className
}: OrderInvoiceActions & {
  order: Pick<
    PegolottiOrder,
    'supplierId' | 'reference' | 'source' | 'sourceInvoiceId' | 'linkedInvoices'
  >
  className?: string
}): React.JSX.Element | null {
  const reconstructed = order.source === 'invoice'
  const invoices = reconstructed
    ? order.sourceInvoiceId
      ? [{ id: order.sourceInvoiceId, number: null }]
      : []
    : order.source === 'portal'
      ? (order.linkedInvoices ?? [])
      : []
  if (!reconstructed && !invoices.length) {
    return null
  }
  return (
    <div
      className={cn('space-y-2', className)}
      role="group"
      aria-label="Justificatifs de la commande"
    >
      <p className="text-xs text-muted-foreground">
        {reconstructed ? 'Facture source' : 'Pièces liées à la commande du portail'}
      </p>
      {invoices.length ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {invoices.map(({ id, number }) => (
            <div key={id} className="flex min-w-0 items-center gap-2">
              {number && <span className="min-w-0 text-sm break-all">{number}</span>}
              <PegolottiInvoicePdfButton
                invoiceId={id}
                accessibilityLabel={
                  number
                    ? `Ouvrir le PDF ${number} de la commande ${order.reference}`
                    : `Ouvrir le PDF original de la commande ${order.reference}`
                }
                label={number ? 'PDF' : 'PDF original'}
                openingInvoice={openingInvoice}
                onOpenInvoice={(invoiceId) => onOpenInvoice(invoiceId, undefined, order.supplierId)}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">PDF source indisponible.</p>
      )}
      {orderInvoiceError && invoices.some(({ id }) => orderInvoiceError.invoiceId === id) && (
        <p className="text-sm text-destructive" role="alert">
          {orderInvoiceError.message}
        </p>
      )}
    </div>
  )
}
