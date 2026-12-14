import { odooInvoiceLayout } from './odoo-invoice-layout'

export const discountNoteInvoice = {
  layout: odooInvoiceLayout('Maraîcher Fictif'),
  text: `Facture FAC/2026/0005
Maraîcher Fictif
Date de facturation : 12/02/2026
Description Quantité Prix unitaire Taxes Montant
[POM1] Pommes golden 10,00 kg 6,38 5.5% 63,80 €
Réduction du prix de 7.42 à 6.38
[CAR2] Carottes 5,00 kg 2,00 5.5% 10,00 €
Montant hors taxes 73,80 €
TVA 5,5% 4,06 €
Total TTC 77,86 €`
}

export const doubledLabelInvoice = {
  layout: odooInvoiceLayout('Primeur Fictif Distribution'),
  text: `SARL Lune - DISTRIBUTION PRIMEUR FICTIF
Facture FAC/2026/0007
Date de la facture :Date de la facture : 03/01/2026
DescriptionDescription QuantitéQuantité Prix unitairePrix unitaire TaxesTaxes MontantMontant
[OIG3] Oignons jaunes 4,00 kg 1,50 5.5% 6,00 €
[AIL4] Ail violet 2,00 kg 3,00 5.5% 6,00 €
Montant HTMontant HT 12,00 €
TVA 5,5% 0,66 €
TotalTotal 12,66 €`
}
