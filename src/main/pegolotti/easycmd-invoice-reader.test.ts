import { expect, it } from 'vitest'
import { readEasyCmdInvoices } from './easycmd-invoice-reader'

it('imports the verified invoice document from the registered portal source', async () => {
  const origin = 'https://supplier.example'
  const source = { listPath: '/Factures', pdfPath: '/Facture/Pdf', idParameter: 'invoice' }
  const listing = `
    <a href="/Facture/Pdf?invoice=188" data-invoice-number="FAC2026-188" data-issued-on="20/11/2026">PDF</a>
    <a href="https://foreign.example/Facture/Pdf?invoice=189">Facture FAC2026-189</a>
    <a href="/Facture/Pdf?invoice=190" data-method="post">Facture FAC2026-190</a>
    <a href="/Other/Pdf?invoice=191">Avoir AV2026-191</a>
  `
  const pdf = '%PDF-1.4\n%%EOF\n'
  const read = async (url: string) => {
    const path = url.slice(origin.length)
    if (path !== '/Factures' && path !== '/Facture/Pdf?invoice=188') {
      throw new Error(`Route inattendue: ${path}`)
    }
    const html = path === '/Factures'
    const response = new Response(html ? listing : pdf, {
      headers: { 'content-type': html ? 'text/html' : 'application/pdf' }
    })
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
  const observation = await readEasyCmdInvoices('connector-1234', origin, source, read, {
    accountKey: 'test-account',
    knownInvoices: new Set(),
    downloadInvoice: (download) => download()
  })
  expect(observation.invoices).toHaveLength(1)
  expect(observation.invoices[0]).toMatchObject({
    number: 'FAC2026-188',
    issuedOn: '2026-11-20',
    currency: 'EUR'
  })
  expect(new TextDecoder().decode(observation.invoices[0]?.pdf)).toBe('%PDF-1.4\n%%EOF\n')
})
