import type { PegolottiSupplier } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'
import { usePegolottiInvoiceSourceNote } from './use-pegolotti-invoice-source-note'

export function PegolottiSupplierCapabilities({
  supplier
}: {
  supplier: PegolottiSupplier
}): React.JSX.Element | null {
  const t = useTranslate()
  const invoiceNote = usePegolottiInvoiceSourceNote(supplier)
  const { connector } = supplier
  if (!connector) {
    return null
  }
  const { ordering } = connector
  const supported = t('pegolotti.suppliers.supported', 'Supported')
  const unsupported = t('pegolotti.suppliers.unsupported', 'Not supported')
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-sm">
      <dt className="font-medium">{t('pegolotti.suppliers.portalOrders', 'Portal orders')}</dt>
      <dd className="text-muted-foreground">
        {connector.orders === 'portal' ? supported : unsupported}
      </dd>
      <dt className="font-medium">{t('pegolotti.suppliers.portalInvoices', 'Portal invoices')}</dt>
      <dd className="text-muted-foreground">
        {connector.invoices === 'portal' ? supported : unsupported}
        {invoiceNote && <p>{invoiceNote}</p>}
      </dd>
      <dt className="font-medium">{t('pegolotti.suppliers.29329eb6a62c', 'Catalogue photos')}</dt>
      <dd className="text-muted-foreground">
        {connector.photos === 'published'
          ? t('pegolotti.suppliers.27816c2f3c31', 'According to published sheets')
          : t('pegolotti.suppliers.0d2e88a81dc4', 'Unavailable')}
      </dd>
      <dt className="font-medium">
        {ordering.entry === 'direct-order'
          ? t('pegolotti.suppliers.directOrderCapability', 'Order form')
          : t('pegolotti.suppliers.e9979ec12b8a', 'Supplier cart')}
      </dt>
      <dd className="text-muted-foreground">
        {ordering.entry === 'direct-order'
          ? t(
              'pegolotti.suppliers.directOrderDraft',
              'Editable draft on the portal; you send it yourself'
            )
          : ordering.entry === 'cart'
            ? ordering.variants
              ? t('pegolotti.suppliers.cartPortalVariants', 'Add, remove, quantity and variant')
              : t('pegolotti.suppliers.cartPortal', 'Add, remove and quantity')
            : t('pegolotti.suppliers.0d2e88a81dc4', 'Unavailable')}
      </dd>
      <dt className="font-medium">
        {t('pegolotti.suppliers.checkoutCapability', 'Order summary')}
      </dt>
      <dd className="text-muted-foreground">
        {ordering.checkout === 'summary'
          ? t(
              'pegolotti.suppliers.checkoutSummary',
              'Opens the portal summary; you place the order yourself'
            )
          : t('pegolotti.suppliers.0d2e88a81dc4', 'Unavailable')}
      </dd>
      <dt className="font-medium">
        {t('pegolotti.suppliers.orderMinimumsCapability', 'Order minimums')}
      </dt>
      <dd className="text-muted-foreground">
        {ordering.orderMinimums
          ? t('pegolotti.suppliers.orderMinimumsRead', '{{count}} conditions read on the portal', {
              count: ordering.orderMinimums,
              defaultValue_one: '{{count}} condition read on the portal'
            })
          : t('pegolotti.suppliers.orderMinimumsNone', 'None read on the portal')}
      </dd>
      {supplier.portalPreview && (
        <>
          <dt className="font-medium">{t('pegolotti.suppliers.20d8f5d42815', 'Live portal')}</dt>
          <dd className="text-muted-foreground">
            {
              {
                'awaiting-connection': t(
                  'pegolotti.suppliers.previewAwaitingConnection',
                  'Checked after sign-in'
                ),
                checking: t('pegolotti.suppliers.previewChecking', 'Checking'),
                ready: t('pegolotti.suppliers.previewReady', 'Checked on the connected portal'),
                unavailable: t('pegolotti.suppliers.previewUnavailable', 'Preview unavailable')
              }[supplier.portalPreview]
            }
          </dd>
        </>
      )}
    </dl>
  )
}
