export const bullaysInvoiceRecipe = {
  listHtml: `<table><thead><tr><th name="invoice_number">Document</th><th name="invoice_date">Émise</th><th>Action</th></tr></thead>
    <tbody><tr><td>FAC/0042</td><td>25/10/2026</td><td><a href="/my/invoices/42">Voir</a></td></tr>
    <tr><td><a href="/shop/cart">Panier</a></td><td>25/10/2026</td></tr></tbody></table>
    <a rel="next" href="/my/invoices/page/2">Suivante</a>`,
  detailHtml: `<span name="amount_total">24,90 €</span>
    <a class="o_download_btn" href="/my/invoices/43?report_type=pdf&amp;download=true">Autre facture</a>
    <a class="o_download_btn" href="/shop/cart?report_type=pdf&amp;download=true">Panier</a>
    <a class="o_download_btn" href="?report_type=pdf&amp;download=true">Document</a>`
}

export const halalFoodServiceOrderRecipe = {
  historyHtml: `<body id="history"><main id="content"><table>
    <thead><tr><th>Référence de commande</th><th>Date</th><th>Prix total</th><th>État</th><th>Détails</th></tr></thead>
    <tbody><tr><td>COMMANDE42</td><td>25/10/2026</td><td>24,90 €</td><td>Livrée</td>
    <td><a href="/index.php?controller=order-detail&amp;id_order=42">Détails</a>
    <a href="/index.php?controller=pdf-invoice&amp;id_order=42">PDF</a></td></tr></tbody></table>
    <a rel="next" href="/historique-commandes?page=2">Suivante</a></main></body>`,
  detailHtml: `<body id="order-detail"><main id="content"><table id="order-products">
    <thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire HT</th><th>Prix total HT</th></tr></thead>
    <tbody><tr><td><strong>Riz basmati 5 kg</strong> Référence : RIZ42</td><td>2</td><td>12,45 €</td>
    <td>24,90 €</td></tr></tbody></table></main></body>`
}
