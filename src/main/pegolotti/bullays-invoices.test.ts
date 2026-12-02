import { describe, expect, it } from 'vitest'
import { isOdooPdf, parseOdooInvoiceDetails, parseOdooInvoiceList } from './odoo-invoice-reading'
import { odooTestPortal } from './odoo-portal.test-fixture'

describe('Bullay’s invoice portal', () => {
  it('uses observed invoice rows and pagination without preserving their private query', () => {
    const listed = parseOdooInvoiceList(
      `
      <html lang="fr-FR"><body><table>
        <thead><tr><th name="invoice_number">Facture</th><th name="invoice_date">Date de facturation</th>
          <th>Échéance</th><th>Montant dû</th></tr></thead>
        <tbody><tr><td><a href="/my/invoices/42?access_token=fixture-private">FAC/2026/0042</a></td>
          <td>25/10/2026</td><td>25/11/2026</td><td>140,12 €</td></tr>
        <tr><td><a href="https://other.example/my/invoices/43">AUTRE/43</a></td><td>25/10/2026</td></tr>
        <tr><td><a href="/my/invoices/44">FAC/2026/0044</a></td><td>31/02/2026</td></tr></tbody>
      </table><ul class="pagination"><li class="active">1</li>
        <li><a class="page-link" href="/my/invoices/page/2?access_token=fixture-private">2</a></li>
      </ul></body></html>`,
      odooTestPortal
    )
    expect(listed).toEqual({
      rows: [
        {
          nativeId: '42',
          number: 'FAC/2026/0042',
          detailPath: '/my/invoices/42',
          issuedOn: '2026-10-25'
        },
        { nativeId: '44', number: 'FAC/2026/0044', detailPath: '/my/invoices/44', issuedOn: null }
      ],
      nextPath: '/my/invoices/page/2',
      recognized: true
    })
    expect(
      parseOdooInvoiceList(
        '<form><input name="login"><input type="password"></form>',
        odooTestPortal
      ).recognized
    ).toBe(false)
    expect(
      parseOdooInvoiceList(
        '<p class="alert alert-warning">There are currently no invoices and payments for your account.</p>',
        odooTestPortal
      )
    ).toEqual({ rows: [], nextPath: null, recognized: true })
  })

  it('uses the verified total field and only a marked download for the same invoice', () => {
    const row = {
      nativeId: '42',
      number: 'FAC/2026/0042',
      detailPath: '/my/invoices/42',
      issuedOn: '2026-10-25'
    }
    const detail = parseOdooInvoiceDetails(
      `
      <div class="o_portal_invoice_sidebar"><h2 class="mb-0 text-break mx-auto"><span>1 234,56 €</span></h2>
        <p>Reste à payer: 12,34 €</p>
        <a href="?report_type=pdf&amp;download=true">Autre action</a>
        <a class="o_download_btn" href="/my/invoices/43?report_type=pdf&amp;download=true">Télécharger</a>
        <a class="o_download_btn" href="?access_token=fixture-private&amp;report_type=pdf&amp;download=true">Télécharger</a>
      </div>`,
      row,
      odooTestPortal
    )
    expect(detail).toEqual({
      totalCents: 123456,
      issuedOn: '2026-10-25',
      pdfPath: '/my/invoices/42?report_type=pdf&download=true'
    })
    expect(
      parseOdooInvoiceDetails(
        `
      <div class="o_portal_invoice_sidebar"><h2>12,34 €</h2>
        <a class="o_download_btn" href="https://other.example/my/invoices/42?report_type=pdf&amp;download=true">Télécharger</a>
      </div>`,
        row,
        odooTestPortal
      )
    ).toEqual({ totalCents: null, issuedOn: '2026-10-25', pdfPath: null })
    expect(isOdooPdf(Buffer.from('%PDF-1.7'))).toBe(true)
    expect(isOdooPdf(Buffer.from('<html>Application error</html>'))).toBe(false)
  })
})
