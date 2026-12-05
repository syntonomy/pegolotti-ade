import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PegolottiService } from './index'
import { createBullaysAdapter } from './odoo-supplier.test-fixture'
import { defaultOdooReadProfile } from './odoo-read-profile'
import { bullaysInvoiceRecipe } from './odoo-presta-document-recipe-samples'
import { SupplierPortalContractError } from './supplier-failure-log'

const testOrigin = 'https://bullays.odoo.com'
const originalPdf = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'

function portalResponse(path: string, body: string, contentType = 'text/html'): Response {
  const response = new Response(body, { headers: { 'content-type': contentType } })
  Object.defineProperty(response, 'url', { value: `${testOrigin}${path}` })
  return response
}

it('reports an incompatible invoice format and reads the same original PDF after a profile correction', async () => {
  const session = '<script>odoo.__session_info__ = {"is_public":false,"uid":52};</script>'
  const pdfPath = '/my/invoices/42?report_type=pdf&download=true'
  const read = async (path: string) => {
    switch (path) {
      case '/my/home':
        return portalResponse(path, session)
      case '/my/invoices':
        return portalResponse(
          path,
          session +
            bullaysInvoiceRecipe.listHtml
              .replace('invoice_number', 'document_number')
              .replace('invoice_date', 'issued_at')
        )
      case '/my/invoices/page/2':
        return portalResponse(
          path,
          `${session}<p class="alert">There are currently no invoices and payments for your account.</p>`
        )
      case '/my/invoices/42':
        return portalResponse(
          path,
          session +
            bullaysInvoiceRecipe.detailHtml.replaceAll('o_download_btn', 'download_document')
        )
      case pdfPath:
        return portalResponse(path, originalPdf, 'application/pdf')
      default:
        throw new Error(`Unexpected non-document request: ${path}`)
    }
  }
  const transport = {
    openLogin: async () => undefined,
    read,
    postJson: async () => {
      throw new Error('Document reading should send no POST')
    }
  }
  const original = createBullaysAdapter(transport)
  const reportReadFailure = vi.fn()
  const downloadInvoice = vi.fn((request: () => Promise<Response>) => request())
  const context = {
    accountKey: await original.verifyAccount!(),
    knownInvoices: new Set<string>(),
    reportReadFailure,
    downloadInvoice
  }
  await expect(original.collectDocuments!(1, context)).rejects.toBeInstanceOf(
    SupplierPortalContractError
  )
  expect(reportReadFailure).toHaveBeenCalledWith(
    'invoice-list',
    expect.any(SupplierPortalContractError)
  )
  expect(downloadInvoice).not.toHaveBeenCalled()
  const corrected = createBullaysAdapter(transport, {
    ...defaultOdooReadProfile,
    documents: {
      invoiceDateField: 'issued_at',
      invoiceNumberField: 'document_number',
      pdfLinkClass: 'download_document'
    }
  })
  const result = await corrected.collectDocuments!(1, context)
  expect(result).toMatchObject({
    invoices: [{ id: 'bullays-42', number: 'FAC/0042', issuedOn: '2026-10-25', totalCents: 2490 }]
  })
  expect(Buffer.from(result.invoices[0]!.pdf).toString()).toBe(originalPdf)
})

it('collects an authenticated price and original PDF, and refuses to mix supplier accounts', async () => {
  const id = 'connector-0123456789abcdef'
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-bullays-test-'))
  let returnFromPortal: (() => void) | undefined
  let account: number | null = null
  let price = '8,43'
  const read = vi.fn(async (path: string) => {
    if (!account) {
      return portalResponse('/web/login', '<form></form>')
    }
    const session = `<script>odoo.__session_info__ = {"is_public":false,"uid":${account}};</script>`
    if (path === '/my/home') {
      return portalResponse(path, session)
    }
    if (path === '/shop') {
      return portalResponse(
        path,
        `${session}
      <form class="oe_product_cart"><h2 class="o_wsale_products_item_title"><a href="/shop/poivron-1564">Poivron</a></h2>
      <div class="product_price"><del><span class="oe_currency_value">12,00</span> €</del>
      <span class="oe_currency_value">${price}</span> € <small>HT</small></div></form>`
      )
    }
    if (path === '/shop/poivron-1564') {
      return portalResponse(
        path,
        `${session}
      <div id="product_details"><h1>Poivron</h1>
      <input type="hidden" name="product_template_id" value="1564">
      <input type="hidden" name="product_id" value="2501">
      <div class="product_price"><del><span class="oe_currency_value">12,00</span> €</del>
      <span class="oe_currency_value">${price}</span> € HT</div></div>`
      )
    }
    if (path === '/my/invoices') {
      return portalResponse(
        path,
        `${session}
      <table><thead><tr><th name="invoice_number">Facture</th><th name="invoice_date">Date de facture</th></tr></thead>
      <tbody><tr><td><a href="/my/invoices/45?access_token=redacted-test">INV/45</a></td><td>10/11/2026</td></tr></tbody></table>`
      )
    }
    if (path === '/my/invoices/45') {
      return portalResponse(
        path,
        `${session}
      <div class="o_portal_invoice_sidebar"><h2 class="mb-0 text-break mx-auto">34,99 €</h2>
      <div class="o_download_pdf"><a class="o_download_btn" href="/my/invoices/45?report_type=pdf&amp;download=true&amp;access_token=redacted-test">Télécharger</a></div></div>`
      )
    }
    if (path === '/my/invoices/45?report_type=pdf&download=true') {
      return portalResponse(path, originalPdf, 'application/pdf')
    }
    throw new Error('Unexpected test request')
  })
  const adapter = createBullaysAdapter(
    {
      read,
      openLogin: async (onReturn) => {
        returnFromPortal = onReturn
      }
    },
    undefined,
    id
  )
  const service = new PegolottiService(root, [adapter])
  try {
    expect((await service.connect(id)).suppliers[0]?.connectionStatus).toBe('awaiting_login')
    expect((await service.checkConnection(id)).suppliers[0]?.connectionStatus).toBe('needs_login')
    expect(read.mock.calls.map(([path]) => path)).toEqual(['/my/home'])
    account = 52
    returnFromPortal?.()
    const verified = await service.checkConnection(id)
    expect(await service.readSupplierRunHistory(id)).toMatchObject([{ status: 'done' }])
    expect(verified.suppliers[0]).toMatchObject({
      connectionStatus: 'connected',
      monitoring: false,
      nextRunAt: null
    })
    expect(verified.prices).toMatchObject([
      {
        reference: 'Odoo 1564',
        amountCents: 843,
        taxBasis: 'HT',
        promotion: 'active',
        previousAmountCents: null
      }
    ])
    expect(await service.searchCatalogue(id, 'poivrôn', 1)).toMatchObject({
      total: 1,
      prices: [{ reference: 'Odoo 1564', amountCents: 843, promotion: 'active' }]
    })
    expect(await readFile(await service.invoicePath(`${id}-45`), 'utf8')).toBe(originalPdf)
    await vi.waitFor(async () => {
      expect(await service.commerce.list(id, '', 0, 10)).toMatchObject({
        state: { status: 'complete', promotionCoverage: 'partial' },
        products: [
          {
            id: '2501',
            name: 'Poivron',
            promotion: 'active',
            promotionEvidence: { kind: 'struck-price', previousAmountCents: 1200 }
          }
        ]
      })
    })
    const reopened = new PegolottiService(root, [adapter])
    await reopened.checkConnection(id)
    expect(await reopened.readSupplierRunHistory(id)).toHaveLength(1)
    price = '8,95'
    const second = await service.sync(id)
    expect(second.prices[0]).toMatchObject({ amountCents: 895, previousAmountCents: 843 })
    expect(await service.priceHistory(id, 'Odoo 1564')).toMatchObject([
      { amountCents: 843, promotion: 'active' },
      { amountCents: 895, promotion: 'active' }
    ])
    expect(second.invoices).toMatchObject([
      { id: `${id}-45`, issuedOn: '2026-11-10', totalCents: 3499 }
    ])
    expect(read.mock.calls.flat().some((path) => path.includes('access_token'))).toBe(false)
    account = 73
    const mismatched = await service.sync(id)
    expect(mismatched.suppliers[0]).toMatchObject({
      status: 'failed',
      connectionStatus: 'needs_login'
    })
    expect(mismatched.prices).toMatchObject([
      {
        supplierId: id,
        reference: 'Odoo 1564',
        amountCents: 895,
        previousAmountCents: 843,
        taxBasis: 'HT',
        promotion: 'active'
      }
    ])
    expect(mismatched.invoices).toMatchObject([
      {
        id: `${id}-45`,
        supplierId: id,
        number: 'INV/45',
        issuedOn: '2026-11-10',
        totalCents: 3499,
        currency: 'EUR'
      }
    ])
  } finally {
    service.stop()
    await rm(root, { recursive: true, force: true })
  }
})

it('reads Bullay’s listed promotions with their previous price without visiting product pages', async () => {
  const session = '<script>odoo.__session_info__ = {"is_public":false,"uid":52};</script>'
  const adapter = createBullaysAdapter({
    openLogin: async () => undefined,
    read: async (path) => {
      if (path === '/my/home') {
        return portalResponse(path, session)
      }
      if (path !== '/shop') {
        throw new Error('Only the promotion listing is available in this test')
      }
      return portalResponse(
        path,
        `${session}
        <article class="oe_product_cart"><h2 class="o_wsale_products_item_title"><a href="/shop/poivron-1564">Poivron</a></h2>
        <div class="product_price"><del><span class="oe_currency_value">12,00</span> €</del>
          <span class="oe_currency_value">8,43</span> € HT</div></article>
        <article class="oe_product_cart"><h2 class="o_wsale_products_item_title"><a href="/shop/sel-42">Sel</a></h2>
        <div class="product_price"><span class="oe_currency_value">4,00</span> € HT</div></article>`
      )
    }
  })
  const account = await adapter.verifyAccount!()
  const { products, coverage } = await adapter.promotions!(account, new AbortController().signal)
  expect({ products, coverage }).toMatchObject({
    coverage: 'partial',
    products: [
      {
        id: 'listing:1564',
        amountCents: 843,
        taxBasis: 'HT',
        promotionEvidence: { kind: 'struck-price', previousAmountCents: 1200 }
      }
    ]
  })
})
