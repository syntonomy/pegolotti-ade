import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'

/** Odoo's stock invoice report, in its French and English editions. */
export const odooEnglishInvoiceHeader = 'Description Quantity Unit Price Taxes Amount'

export function odooInvoiceLayout(invoiceIssuer: string): PegolottiInvoiceLayout {
  return {
    revision: 1,
    issuer: invoiceIssuer,
    headings: {
      invoice: ['Facture', 'Facture client', 'Invoice'],
      creditNote: ['Avoir', 'Credit Note']
    },
    dateLabel: [
      'Date de facturation',
      'Date de la facture',
      'Date de l’avoir',
      'Invoice Date',
      'Credit Note Date'
    ],
    totals: {
      ht: ['Montant hors taxes', 'Montant HT', 'Total HT', 'Untaxed Amount'],
      ttc: ['Total TTC', 'Total']
    },
    lines: {
      header: ['Description', 'Quantité', 'Prix unitaire', 'Taxes', 'Montant'],
      columns: ['name', 'quantity', 'billingUnit', 'unitPrice', 'vatRate', 'total'],
      rowShape: 'single-line',
      end: [
        'Conditions de règlement',
        'Modalités de règlement',
        'Communication de paiement',
        'Payment terms',
        'Payment Communication',
        'Page'
      ],
      taxBasis: 'proved-by-subtotal'
    }
  }
}

/** The layout a connector's invoices are read by: its own, else Odoo's stock report. */
export function connectorInvoiceLayout(
  manifest: Readonly<{
    version: number
    invoiceIssuer?: string
    invoiceLayout?: PegolottiInvoiceLayout
  }>
): PegolottiInvoiceLayout | undefined {
  return (
    manifest.invoiceLayout ??
    (manifest.version === 2 && manifest.invoiceIssuer
      ? odooInvoiceLayout(manifest.invoiceIssuer)
      : undefined)
  )
}
