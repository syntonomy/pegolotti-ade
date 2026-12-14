import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'
import { odooInvoiceLayout } from './odoo-invoice-layout'

export const odooStandardInvoice = {
  layout: odooInvoiceLayout('Épicerie Exemple'),
  text: `Facture FAC/0042
Épicerie Exemple
Date de facturation : 25/10/2026
Description Quantité Prix unitaire Taxes Montant
[RIZ42] Riz basmati 5 kg 2,00 Unité(s) 12,45 5.5% 24,90 €
Montant hors taxes 24,90 €
TVA 5,5% 1,37 €
Total TTC 26,27 €`
}

const labelThenAmountsLayout: PegolottiInvoiceLayout = {
  revision: 1,
  issuer: 'Primeurs Exemple',
  headings: { invoice: ['Facture fournisseur'], creditNote: ['Avoir fournisseur'] },
  numberLabel: ['Numéro'],
  dateLabel: ['Date'],
  orderReferenceLabel: ['Référence commande', 'Référence de la commande'],
  totals: { ht: ['Total HT'], ttc: ['Total TTC'], merchandise: ['Marchandises HT'] },
  lines: {
    header: ['Désignation / Conditionnement', 'Prix du colis HT', 'Total HT'],
    columns: ['reference', 'name', 'quantity', 'unitPrice', 'total'],
    rowShape: 'label-then-amounts',
    billingUnitLabel: ['Unité facturée'],
    end: ['Frais de livraison', 'Autres frais'],
    taxBasis: 'HT'
  }
}

export const labelThenAmountsInvoice = {
  layout: labelThenAmountsLayout,
  text: `Facture fournisseur
Fournisseur : Primeurs Exemple
Numéro : FAC/0042
Date : 25/10/2026
Référence commande : COMMANDE42
Désignation / Conditionnement Prix du colis HT Total HT
RIZ42 Riz basmati 5 kg
Unité facturée : sac
2 12,45 EUR 24,90 EUR
Marchandises HT : 24,90 EUR
Total HT : 24,90 EUR
Total TTC : 26,27 EUR`
}
