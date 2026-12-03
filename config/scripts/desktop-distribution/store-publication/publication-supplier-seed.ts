import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SupplierStorage } from '../../../../src/main/pegolotti/supplier-storage'
import { PegolottiConnectorActivationStore } from '../../../../src/main/pegolotti/connector-activation-store'
import { pegolottiConnectorManifestSchema } from '../../../../src/shared/pegolotti-connector-manifest'
import { connectorManifestId } from '../../../../src/main/pegolotti/connector-activation-record'
import { connectorRecipeFixture } from '../../../../src/main/pegolotti/connector-recipe-fixture'
import { connectorRecipeInvoicePdf } from '../../../../src/main/pegolotti/connector-recipe-pdf'
import { createDeclarativeSupplierAdapter } from '../../../../src/main/pegolotti/declarative-supplier-adapter'
import {
  readManualInvoicePdfs,
  manualSupplierInvoiceId
} from '../../../../src/main/pegolotti/manual-supplier-invoice-pdfs'
import { parseSupplierInvoice } from '../../../../src/main/pegolotti/supplier-invoice-parser'
import { invoiceReconstructionDigest } from '../../../../src/main/pegolotti/supplier-invoice-reconstruction-digest'
import { pdfText } from '../../../../src/main/google/google-pdf-text'

export async function seedPublicationSupplier(profilePath: string) {
  const owner = JSON.parse(
    await readFile(join(profilePath, '.pegolotti-publication-owner.json'), 'utf8')
  )
  assert.equal(owner.kind, 'pegolotti-store-publication')
  assert.equal(owner.fictitiousData, true)
  assert.equal(owner.profilePath, await realpath(profilePath))
  const seed = JSON.parse(await readFile(join(profilePath, 'publication-seed.json'), 'utf8'))
  assert(typeof seed.profileId === 'string' && /^[a-zA-Z0-9_-]+$/.test(seed.profileId))
  const manifest = pegolottiConnectorManifestSchema.parse({
    version: 1,
    name: 'Fournisseur fictif - Atelier des Saisons',
    origin: 'https://publication-fictive.example.com',
    loginPath: '/connexion',
    routes: {
      account: '/api/account',
      catalogue: '/api/catalogue',
      invoices: '/api/invoices',
      invoicePdf: '/api/invoice.pdf',
      orders: '/api/orders',
      cart: '/api/cart',
      cartMutation: '/api/cart/lines'
    },
    orderSource: 'invoice'
  })
  assert.equal(manifest.version, 1)
  if (manifest.version !== 1) {
    throw new Error('The fictional manifest must be declarative')
  }
  const supplierId = connectorManifestId(manifest)
  const businessRoot = join(profilePath, 'profiles', seed.profileId, 'pegolotti-ade')
  const storage = new SupplierStorage(businessRoot, [
    {
      id: supplierId,
      name: manifest.name,
      description:
        'Données fictives enregistrées localement ; aucune connexion fournisseur réelle.',
      orderSource: 'invoice'
    }
  ])
  const existing = storage
    .snapshot()
    .invoices.filter((invoice) => invoice.supplierId === supplierId)
  assert.equal(
    existing.length,
    0,
    'Supplier fixture import already ran; use a new publication profile'
  )
  const fixtureDirectory = join(profilePath, 'publication-documents.noindex')
  await mkdir(fixtureDirectory, { mode: 0o700 })
  const date = new Date().toISOString().slice(0, 10)
  const bytes = connectorRecipeInvoicePdf([
    'Facture F-PUBLICATION-001',
    'Fournisseur fictif - donnees de demonstration',
    `Date : ${date}`,
    'Référence | Désignation | Quantité | Prix unitaire HT | Total HT',
    'RIZ-5 | Riz basmati 5 kg | 2 | 21,00 | 42,00',
    'Total HT : 42,00 EUR',
    'TVA 5,5 % : 2,31 EUR',
    'Total TTC : 44,31 EUR',
    'Document fictif - aucune transaction commerciale.'
  ])
  const pdfPath = join(fixtureDirectory, 'facture-fictive.pdf')
  await writeFile(pdfPath, bytes, { flag: 'wx', mode: 0o600 })
  const { invoices, rejected } = await readManualInvoicePdfs([pdfPath], () => {})
  assert.equal(rejected, 0)
  assert.equal(storage.importManualInvoices(supplierId, invoices).imported, 1)
  const started = performance.now()
  const reading = await pdfText(new Uint8Array(bytes))
  const analysis = parseSupplierInvoice(supplierId, reading.text)
  const sourceHash = invoiceReconstructionDigest(bytes)
  const invoiceId = manualSupplierInvoiceId(
    supplierId,
    createHash('sha256').update(bytes).digest('hex')
  )
  storage.saveInvoiceAnalysis(supplierId, invoiceId, analysis, sourceHash, {
    completedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started)
  })
  const fixture = connectorRecipeFixture(manifest)
  const adapter = createDeclarativeSupplierAdapter(supplierId, manifest, fixture.transport)
  const account = await adapter.verifyAccount!()
  const scan = storage.catalogueProducts.begin(supplierId, adapter.catalogueSourceVersion)
  let cursor: string | null = null
  do {
    const page = await adapter.catalogue!(account, cursor)
    storage.catalogueProducts.commitPage(supplierId, scan.scanId, page)
    cursor = page.nextCursor
  } while (cursor !== null)
  const activated = new PegolottiConnectorActivationStore(businessRoot).complete(
    {
      taskId: 'publication-fictional-supplier',
      dispatchId: `publication-${randomUUID()}`,
      commit: owner.sourceCommit
    },
    manifest
  )
  assert.equal(activated.status, 'activated')
  const product = storage.restaurantStore.createProduct({ name: 'Riz basmati', unit: 'kg' })
  const linked = storage.restaurantStore.linkOffer({
    productId: product.id,
    supplierId,
    supplierProductId: 'rice-5',
    kind: 'exact',
    relationship: 'identique',
    quantityPerPack: 5,
    expectedPackQuantity: 5
  })
  assert(linked.offers[0], 'The real store service did not link the fictional reference')
  storage.restaurantStore.setDefaultOffer(product.id, linked.offers[0].id)
  const saved = storage.snapshot().invoices.find((invoice) => invoice.id === invoiceId)
  assert(saved, 'The fictional PDF is absent from the production business read')
  const catalogue = storage.catalogueProducts.list(supplierId, '', 0, 30)
  assert.equal(catalogue.total, 2)
  const catalogueProgress = storage.catalogueProducts.progress(
    supplierId,
    adapter.catalogueSourceVersion
  )
  assert.equal(adapter.catalogueSourceVersion, 1)
  assert.equal(catalogueProgress.status, 'complete')
  const report = {
    schemaVersion: 1,
    sourceCommit: owner.sourceCommit,
    profilePath,
    supplierId,
    supplierName: manifest.name,
    origin: manifest.origin,
    pdf: {
      path: pdfPath,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      pages: reading.pages
    },
    invoice: saved,
    analysisStatus: analysis.status,
    catalogue: catalogue.products.map(({ id, name, amountCents, sourceUrl }) => ({
      id,
      name,
      amountCents,
      sourceUrl
    })),
    catalogueProgress: { sourceVersion: adapter.catalogueSourceVersion, ...catalogueProgress },
    linkedStoreProductId: product.id,
    dataSource: 'Existing connector-recipe fixtures, production PDF reader/parser/storage services',
    connectionEstablished: false,
    nativeFilePickerQualified: false,
    aiInferenceRequested: false
  }
  await writeFile(
    join(profilePath, 'publication-supplier-seed.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    { flag: 'wx', mode: 0o600 }
  )
  return report
}
