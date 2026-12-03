import { cn } from '@/lib/class-names'
import type { PegolottiOrder, PegolottiSupplierId } from '../../../../shared/pegolotti'
import { PegolottiInvoicePdfButton } from './PegolottiInvoicePdfButton'
import type { OrderInvoiceError } from './use-pegolotti-invoice-opening'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
      aria-label={t('pegolotti.invoices.b1fdb53fe6e0', 'Order documents')}
    >
      <p className="text-xs text-muted-foreground">
        {reconstructed
          ? t('pegolotti.invoices.ac24cd2326b0', 'Source invoice')
          : t('pegolotti.invoices.034b289e6c4a', 'Documents linked to the portal order')}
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
                    ? t(
                        'pegolotti.invoices.f7b626fee8c4',
                        'Open PDF {{value0}} for order {{value1}}',
                        { value0: number, value1: order.reference }
                      )
                    : t(
                        'pegolotti.invoices.b0551bd342d3',
                        'Open original PDF for order {{value0}}',
                        { value0: order.reference }
                      )
                }
                label={
                  number
                    ? t('pegolotti.invoices.166586c41933', 'PDF')
                    : t('pegolotti.invoices.cca4ff21153b', 'Original PDF')
                }
                openingInvoice={openingInvoice}
                onOpenInvoice={(invoiceId) => onOpenInvoice(invoiceId, undefined, order.supplierId)}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.invoices.7af8bbbff471', 'Source PDF unavailable.')}
        </p>
      )}
      {orderInvoiceError && invoices.some(({ id }) => orderInvoiceError.invoiceId === id) && (
        <p className="text-sm text-destructive" role="alert">
          {orderInvoiceError.message}
        </p>
      )}
    </div>
  )
}
