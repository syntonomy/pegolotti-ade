import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'

/** Odoo's stock invoice report, in its French and English editions. */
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
      header: [
        ['Description', 'Quantité', 'Prix unitaire', 'Taxes', 'Montant'],
        ['Description', 'Quantity', 'Unit Price', 'Taxes', 'Amount']
      ],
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

type InvoiceLayoutManifest = Readonly<{
  version: number
  invoiceIssuer?: string
  invoiceLayout?: PegolottiInvoiceLayout
}>

/** How a connector's invoices are read: its own layout, else Odoo's stock report. */
export function connectorInvoiceReading(
  manifest: InvoiceLayoutManifest
): { layout: PegolottiInvoiceLayout; origin: 'manifest' | 'standard' } | undefined {
  if (manifest.invoiceLayout) {
    return { layout: manifest.invoiceLayout, origin: 'manifest' }
  }
  return manifest.version === 2 && manifest.invoiceIssuer
    ? { layout: odooInvoiceLayout(manifest.invoiceIssuer), origin: 'standard' }
    : undefined
}

/** The layout a connector's invoices are read by: its own, else Odoo's stock report. */
export function connectorInvoiceLayout(
  manifest: InvoiceLayoutManifest
): PegolottiInvoiceLayout | undefined {
  return connectorInvoiceReading(manifest)?.layout
}
