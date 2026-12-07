import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'

export function readPrestaShopDocumentRecipe(
  manifest: PegolottiDeclarativeSupplierManifest,
  path: string,
  invoicePdf: string | undefined
): Response | undefined {
  if (!manifest.prestashopDocuments && !manifest.prestashopAccount) {
    return undefined
  }
  const { routes } = manifest
  const detail = '/index.php?controller=order-detail&id_order=71'
  const invoice = '/index.php?controller=pdf-invoice&id_order=71'
  const document =
    path === routes.account
      ? '<body id="my-account"><main id="content"></main></body>'
      : path === routes.orders
        ? `<body id="history"><main id="content"><table>
              <thead><tr><th>Référence de commande</th><th>Date</th><th>Prix total</th><th>État</th></tr></thead>
              <tbody><tr><td>BC-71</td><td>19/10/2026</td><td>82,30 €</td><td>Livrée</td><td>
              <a href="${detail}">Détails</a>${invoicePdf === invoice ? `<a href="${invoice}">Facture</a>` : ''}
              </td></tr></tbody></table></main></body>`
        : path === detail
          ? `<body id="order-detail"><main id="content"><table id="order-products">
                <thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire HT</th><th>Prix total HT</th></tr></thead>
                <tbody><tr><td><strong>Riz basmati 10 kg</strong> Référence : RIZ-10</td><td>2</td><td>39,00 €</td><td>78,00 €</td></tr></tbody>
                </table></main></body>`
          : undefined
  if (!document) {
    return undefined
  }
  const response = new Response(
    document.replace(
      '</body>',
      '<script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script></body>'
    ),
    { headers: { 'content-type': 'text/html' } }
  )
  Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
  return response
}
