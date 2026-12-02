import assert from 'node:assert/strict'
import type { PegolottiOdooSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { OdooTransport } from './odoo-portal-read'
import { connectorRecipeInvoicePdf } from './connector-recipe-pdf'

const session = '<script>odoo.__session_info__ = {"uid":37,"is_public":false};</script>'
type OdooRecipeProduct = { path: string; id: number; template: number; size: number; euro: string }

function price(euro: string) {
  return `<div class="product_price">
    <span class="oe_price"><span class="oe_currency_value">${euro}</span> €</span> HT
  </div>`
}

function listProduct(product: OdooRecipeProduct, next?: string) {
  return `<form class="oe_product_cart">
    <h2 class="o_wsale_products_item_title"><a href="${product.path}">Riz basmati ${product.size} kg</a></h2>
    ${price(product.euro)}
  </form>${next ? `<a class="page-link" href="${next}">Page suivante</a>` : ''}`
}

function viewProduct({ id, template, size, euro }: OdooRecipeProduct) {
  return `
  <script type="application/ld+json">[{"@type":"Product","sku":"RIZ-${size}"}]</script>
  <div id="product_details">
    <h1>Riz basmati ${size} kg</h1>
    <input type="hidden" name="product_id" value="${id}" />
    <input type="hidden" name="product_template_id" value="${template}" />
    <input type="number" name="add_qty" min="1" step="1" />
    ${price(euro)}
    <a id="add_to_cart" href="#">Ajouter au panier</a>
  </div>`
}

function cartLine(id: number, product: number, name: string, quantity: number) {
  return `<div class="o_cart_product">
    <h6>${name}</h6>
    <input class="js_quantity" data-line-id="${id}" data-product-id="${product}" value="${quantity}" />
    <a class="js_delete_product" href="#">Enlever</a>
  </div>`
}

export function connectorOdooRecipeFixture(manifest: PegolottiOdooSupplierManifest) {
  const { origin, routes, invoiceIssuer } = manifest
  const first = {
    path: `${routes.catalogue}/riz-basmati-5-442`,
    id: 141,
    template: 442,
    size: 5,
    euro: '21,00'
  }
  const second = {
    path: `${routes.catalogue}/riz-basmati-10-443`,
    id: 142,
    template: 443,
    size: 10,
    euro: '39,00'
  }
  const reads = new Set<string>()
  const writes: string[] = []
  let forbidden = false
  let quantity = 0
  const pdf = connectorRecipeInvoicePdf([
    invoiceIssuer,
    'Facture F-123',
    'Date de facturation : 20/10/2026',
    'Description Quantité Prix unitaire Taxes Montant',
    '[RIZ-5] Riz basmati 5 kg 2 Unité 21,00 TVA 5,5% 42,00 EUR',
    'Montant hors taxes : 42,00 EUR',
    'Total TTC : 44,31 EUR'
  ])
  const next = `${routes.catalogue}/page/2`
  const details = `${routes.invoices}/123`
  const download = `${details}?report_type=pdf&download=true`
  const invoiceTable = `<table><thead><tr><th name="invoice_number">Facture</th>
    <th name="invoice_date">Date de facture</th></tr></thead>
    <tbody><tr><td><a href="${details}">F-123</a></td><td>20/10/2026</td></tr></tbody></table>`
  const invoiceDetail = `<div class="o_portal_invoice_sidebar"><h2 class="mb-0 text-break mx-auto">44,31 €</h2>
    <div class="o_download_pdf"><a class="o_download_btn" href="${details}?report_type=pdf&amp;download=true">Télécharger</a></div></div>`

  function response(path: string, body: BodyInit, contentType: string): Response {
    const result = new Response(body, { headers: { 'content-type': contentType } })
    Object.defineProperty(result, 'url', { value: new URL(path, origin).href })
    return result
  }

  function html(path: string, body: string): Response {
    return response(path, session + body, 'text/html')
  }

  function reject(): never {
    forbidden = true
    throw new Error('Appel Odoo inattendu pendant la recette isolée.')
  }

  const transport: Omit<OdooTransport, 'odooPortal'> = {
    async openLogin() {
      reject()
    },
    async read(path) {
      reads.add(path)
      switch (path) {
        case routes.account:
          return html(path, '')
        case routes.catalogue:
          return html(path, listProduct(first, next))
        case next:
          return html(path, listProduct(second))
        case first.path:
          return html(path, viewProduct(first))
        case second.path:
          return html(path, viewProduct(second))
        case routes.invoices:
          return html(path, invoiceTable)
        case details:
          return html(path, invoiceDetail)
        case download:
          return response(path, Uint8Array.from(pdf), 'application/pdf')
        case routes.cart: {
          const original = cartLine(811, 401, 'Huile d’olive', 4)
          const line = quantity ? cartLine(837, 141, 'Riz basmati 5 kg', quantity) : ''
          return html(path, `<div id="cart_products">${original}${line}</div>`)
        }
        default:
          return reject()
      }
    },
    async postJson(path, body) {
      if (!body || typeof body !== 'object' || !('params' in body)) {
        return reject()
      }
      const { params } = body
      if (path === routes.variant && params && typeof params === 'object') {
        const templateId = 'product_template_id' in params ? params.product_template_id : null
        const product = [first, second].find(({ template }) => template === templateId)
        if (!product) {
          return reject()
        }
        assert.deepEqual(params, {
          product_template_id: product.template,
          product_id: false,
          combination: [],
          add_qty: 1
        })
        return response(
          path,
          JSON.stringify({
            result: {
              product_template_id: product.template,
              product_id: product.id,
              is_combination_possible: true,
              ...(product === first && {
                is_storable: true,
                free_qty: -3,
                allow_out_of_stock_order: true
              })
            }
          }),
          'application/json'
        )
      }
      writes.push(path)
      if (path === routes.cartAdd && quantity === 0) {
        assert.deepEqual(body.params, { product_template_id: 442, product_id: 141, quantity: 2 })
        quantity = 2
      } else if (path === routes.cartUpdate && quantity === 2) {
        assert.deepEqual(body.params, { line_id: 837, product_id: 141, quantity: 3 })
        quantity = 3
      } else if (path === routes.cartUpdate && quantity === 3) {
        assert.deepEqual(body.params, { line_id: 837, product_id: 141, quantity: 0 })
        quantity = 0
      } else {
        return reject()
      }
      return response(path, '{"result":{}}', 'application/json')
    }
  }
  return {
    transport,
    pdf,
    verifyRequests() {
      assert.equal(forbidden, false)
      for (const path of [
        routes.account,
        routes.catalogue,
        next,
        first.path,
        second.path,
        routes.invoices,
        details,
        download,
        routes.cart
      ]) {
        assert(reads.has(path))
      }
      assert.deepEqual(writes, [routes.cartAdd, routes.cartUpdate, routes.cartUpdate])
    }
  }
}
