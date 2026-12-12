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
      <dt className="font-medium">{t('pegolotti.suppliers.e9979ec12b8a', 'Supplier cart')}</dt>
      <dd className="text-muted-foreground">
        {
          {
            portal: 'Ajout, retrait et quantité',
            'portal-variants': 'Ajout, retrait, quantité et variante',
            unavailable: 'Indisponible'
          }[connector.cart]
        }
      </dd>
      {supplier.portalPreview && (
        <>
          <dt className="font-medium">{t('pegolotti.suppliers.20d8f5d42815', 'Live portal')}</dt>
          <dd className="text-muted-foreground">
            {
              {
                'awaiting-connection': 'Vérification après connexion',
                checking: 'Vérification en cours',
                ready: 'Vérifié sur le portail connecté',
                unavailable: 'Aperçu indisponible'
              }[supplier.portalPreview]
            }
          </dd>
        </>
      )}
    </dl>
  )
}
