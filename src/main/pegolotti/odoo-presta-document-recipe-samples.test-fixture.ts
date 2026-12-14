export const odooInvoiceRecipe = {
  listHtml: `<table><thead><tr><th name="invoice_number">Document</th><th name="invoice_date">Émise</th><th>Action</th></tr></thead>
    <tbody><tr><td>FAC/0042</td><td>25/10/2026</td><td><a href="/my/invoices/42">Voir</a></td></tr>
    <tr><td><a href="/shop/cart">Panier</a></td><td>25/10/2026</td></tr></tbody></table>
    <a rel="next" href="/my/invoices/page/2">Suivante</a>`,
  detailHtml: `<span name="amount_total">24,90 €</span>
    <a class="o_download_btn" href="/my/invoices/43?report_type=pdf&amp;download=true">Autre facture</a>
    <a class="o_download_btn" href="/shop/cart?report_type=pdf&amp;download=true">Panier</a>
    <a class="o_download_btn" href="?report_type=pdf&amp;download=true">Document</a>`
}
