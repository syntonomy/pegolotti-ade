import assert from 'node:assert/strict'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { PegolottiConnectorId } from '../../shared/pegolotti'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { connectorRecipeInvoiceLayout } from './connector-recipe-pdf'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { waitForConnectorRecipeChange, withConnectorRecipe } from './connector-recipe-runtime'

export async function runConnectorReadOnlyRecipe(
  manifest: PegolottiDeclarativeSupplierManifest,
  id: PegolottiConnectorId
): Promise<PegolottiConnectorRecipeProof> {
  assert.equal(manifest.mode, 'catalogue-read-only')
  const coverage = manifest.catalogueCoverage
  assert(coverage === 'partial' || coverage === 'complete')
  const complete = coverage === 'complete'
  const invoices = manifest.invoiceImport
  assert(invoices?.mode === 'manual')
  assert.equal(manifest.orderSource, 'invoice')
  const checkout = manifest.checkout
  assert(checkout?.state === 'unavailable')
  const catalogueContract = manifest.prestashopCatalogue
  const fixtureManifest =
    complete && catalogueContract && !manifest.programs?.catalogue
      ? {
          ...manifest,
          prestashopCatalogue: {
            ...catalogueContract,
            categoryPaths: catalogueContract.categoryPaths.slice(0, 2)
          }
        }
      : manifest
  const fixture = connectorRecipeFixture(fixtureManifest)
  const adapter = createDeclarativeSupplierAdapter(
    id,
    { ...fixtureManifest, invoiceLayout: connectorRecipeInvoiceLayout },
    fixture.transport
  )
  assert.equal(adapter.cart, undefined)
  assert.equal(adapter.openCheckout, undefined)
  return withConnectorRecipe(adapter, async (service, updates) => {
    const snapshot = await service.checkConnection(id)
    assert.equal(snapshot.suppliers[0]?.connectionStatus, 'connected')
    await waitForConnectorRecipeChange(updates, async () => {
      const state = await service.commerce.state(id)
      if (state.status === 'failed' || (complete && state.status === 'partial')) {
        throw fixture.incompleteCatalogue()
      }
      return state.status === (complete ? 'complete' : 'partial') ? state : undefined
    })
    const catalogue = await service.commerce.list(id, '', 0, 10)
    assert.equal(catalogue.state.status, complete ? 'complete' : 'partial')
    if (!complete) {
      assert.equal(catalogue.state.partialReason, 'portal-limit')
    }
    assert.equal(catalogue.state.cartAvailable, false)
    assert.deepEqual(
      catalogue.products
        .map(({ id, name, amountCents, taxBasis }) => ({
          id,
          name,
          amountCents,
          taxBasis
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      [
        ...(complete
          ? [{ id: 'rice-10', name: 'Riz basmati', amountCents: 3900, taxBasis: 'HT' }]
          : []),
        { id: 'rice-5', name: 'Riz basmati', amountCents: 2100, taxBasis: 'HT' }
      ]
    )
    await assert.rejects(service.commerce.readCart(id))
    await assert.rejects(
      service.commerce.prepareCartChange(id, { kind: 'add', productId: 'rice-5', quantity: 1 })
    )
    const imported = await service.importManualInvoices(id, [
      { fileName: 'Facture de recette.pdf', pdf: fixture.pdf }
    ])
    assert.equal(imported.imported, 1)
    const saved = await waitForConnectorRecipeChange(updates, async () => {
      const current = await service.snapshot()
      return current.orders?.some((order) => order.source === 'invoice') ? current : undefined
    })
    assert.equal(saved.invoices[0]?.source, 'manual')
    assert.equal(saved.orders?.[0]?.source, 'invoice')
    fixture.verifyRequests([])
    return {
      source: 'fixture',
      session: 'verified',
      scope: 'catalogue-read-only',
      catalogueCoverage: coverage,
      catalogue: complete ? ['pagination', 'references', 'prices'] : ['references', 'prices'],
      invoices,
      ...(manifest.promotions && { promotions: manifest.promotions }),
      orders: 'invoice',
      cart: [],
      checkout
    }
  })
}
