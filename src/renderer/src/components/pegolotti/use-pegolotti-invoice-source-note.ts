import type { PegolottiSupplier } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'

/** Why invoices are not read on the portal: the engine's observed channel, else the connector's note. */
export function usePegolottiInvoiceSourceNote(
  supplier: Pick<PegolottiSupplier, 'invoiceChannel' | 'invoiceImportReason'>
): string | undefined {
  const t = useTranslate()
  switch (supplier.invoiceChannel) {
    case 'disabled-by-supplier':
      return t(
        'pegolotti.invoiceChannel.disabledBySupplier',
        'The supplier has turned off invoice downloads on its site: save its invoices in the invoice inbox.'
      )
    case 'sent-by-email':
      return t(
        'pegolotti.invoiceChannel.sentByEmail',
        'The supplier sends its invoices by email: save them in the invoice inbox.'
      )
    case 'no-section-found':
      return t(
        'pegolotti.invoiceChannel.noSectionFound',
        'No invoice section was found on the supplier’s site: save its invoices in the invoice inbox.'
      )
    case 'links-without-pdf':
      return t(
        'pegolotti.invoiceChannel.linksWithoutPdf',
        'The supplier’s site shows invoice links, but none of them returned a PDF: save its invoices in the invoice inbox.'
      )
    case undefined:
      return supplier.invoiceImportReason
  }
}
