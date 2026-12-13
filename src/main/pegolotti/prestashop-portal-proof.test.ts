import type * as timers from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { verifyObservedPrestaShopDocuments } from './prestashop-portal-proof'
import { SupplierLoginRequired } from './supplier-adapter'

vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof timers>()),
  setTimeout: async () => {}
}))

const origin = 'https://documents.example.com'
const accountUrl = new URL('/compte', origin)
const historyUrl = new URL('/commandes', origin)
const invoiceBase = `${origin}/index.php?controller=pdf-invoice`

function marker(invoice?: string, email = 'recette@merchant.invalid') {
  return `<script>var prestashop = ${JSON.stringify({
    customer: { is_logged: true, email },
    ...(invoice && { urls: { pages: { pdf_invoice: invoice } } })
  })};</script>`
}

function history(orders: number[], next = '', invoice?: string) {
  return `<body id="history">${marker(invoice)}<main id="content"><table><thead>
    <tr><th>Référence de commande</th><th>Date</th><th>Prix total</th><th>État</th></tr>
    </thead><tbody>${orders
      .map(
        (id) => `<tr><td>CMD-${id}</td><td>13/11/2026</td><td>5,50 €</td><td>Livrée</td>
        <td><a href="/index.php?controller=order-detail&amp;id_order=${id}">Détail</a></td></tr>`
      )
      .join('')}</tbody></table>${next}</main></body>`
}

function detail(invoice?: string) {
  return `<body id="order-detail">${marker(invoice)}<main id="content"><table id="order-products">
    <thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire HT</th><th>Prix total HT</th></tr></thead>
    <tbody><tr><td>Farine</td><td>2</td><td>2,75 €</td><td>5,50 €</td></tr></tbody>
    </table></main></body>`
}

function response(url: string, body: string, contentType = 'text/html') {
  const result = new Response(body, { headers: { 'content-type': contentType } })
  Object.defineProperty(result, 'url', { value: url })
  return result
}

function portal(afterInvoice: () => void = () => {}, account = () => marker()) {
  return async (value: string) => {
    const url = new URL(value)
    if (url.pathname === '/compte') {
      return response(value, `<body id="my-account">${account()}</body>`)
    }
    if (url.pathname === '/commandes') {
      return response(
        value,
        url.search
          ? history([14])
          : history([11, 12, 13], '<a rel="next" href="?page=2">Suivante</a>')
      )
    }
    if (url.searchParams.get('controller') === 'order-detail') {
      return response(
        value,
        detail(url.searchParams.get('id_order') === '14' ? invoiceBase : undefined)
      )
    }
    if (url.href === `${invoiceBase}&id_order=14`) {
      afterInvoice()
      return response(value, '%PDF-1.5\n', 'application/pdf')
    }
    throw new Error('Unobserved invoice address')
  }
}

it('finds an invoice published only in a fourth order detail on the next history page', async () => {
  const proof = await verifyObservedPrestaShopDocuments(
    portal(),
    accountUrl,
    historyUrl,
    () => true
  )
  expect(proof).toMatchObject({
    details: 'verified',
    invoices: 'verified',
    pagination: true,
    incomplete: false,
    invoiceCoverage: 'all-linked'
  })
})

it('reports a supplier-wide invoice refusal from its published endpoint without claiming a PDF', async () => {
  const read = async (value: string) => {
    const url = new URL(value)
    if (url.pathname === '/compte') {
      return response(value, `<body id="my-account">${marker()}</body>`)
    }
    if (url.pathname === '/commandes') {
      return response(value, history([11, 12, 13, 14], '', invoiceBase))
    }
    if (url.searchParams.get('controller') === 'order-detail') {
      return response(value, detail(invoiceBase))
    }
    return response(value, 'Les factures sont désactivées sur cette boutique.')
  }
  expect(
    await verifyObservedPrestaShopDocuments(read, accountUrl, historyUrl, () => true)
  ).toMatchObject({
    details: 'verified',
    invoices: 'unavailable',
    incomplete: false,
    invoiceCoverage: 'supplier-disabled',
    invoiceUnavailableReason: 'disabled-by-supplier'
  })
})

it('rejects a late invoice proof when the account changes during its download', async () => {
  let changed = false
  const read = portal(
    () => {
      changed = true
    },
    () => marker(undefined, changed ? 'other@merchant.invalid' : 'recette@merchant.invalid')
  )
  await expect(
    verifyObservedPrestaShopDocuments(read, accountUrl, historyUrl, () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
})
