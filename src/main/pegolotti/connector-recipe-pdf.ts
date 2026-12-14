import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'

export const connectorRecipeInvoiceLayout: PegolottiInvoiceLayout = {
  revision: 1,
  issuer: 'Grossiste de recette',
  headings: { invoice: ['Facture'], creditNote: ['Avoir'] },
  dateLabel: ['Date'],
  totals: { ht: ['Total HT'], ttc: ['Total TTC'] },
  lines: {
    header: ['Référence', 'Désignation', 'Quantité', 'Prix unitaire HT', 'Total HT'],
    columns: ['reference', 'name', 'quantity', 'unitPrice', 'total'],
    rowShape: 'single-line',
    end: ['TVA', 'Page'],
    taxBasis: 'HT'
  }
}

export function connectorRecipeInvoicePdf(
  lines: readonly string[] = [
    'Grossiste de recette',
    'Facture F-123',
    'Date : 2026-10-20',
    'Référence | Désignation | Quantité | Prix unitaire HT | Total HT',
    'RIZ-5 | Riz basmati 5 kg | 2 | 21,00 | 42,00',
    'Total HT : 42,00 EUR',
    'Total TTC : 44,31 EUR'
  ]
): Buffer {
  const stream = [
    'BT /F1 12 Tf 15 TL 20 144 Td',
    ...lines.map((line) => {
      const escaped = line.replace(/[\\()]/g, '\\$&').replace(/’/g, '\\222')
      return `(${escaped}) Tj T*`
    }),
    'ET'
  ].join('\n')
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 520 172]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${Buffer.byteLength(stream, 'latin1')}>>\nstream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf, 'latin1')
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0')
  })
  const start = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${offset} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}
