import assert from 'node:assert/strict'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { PegolottiConnectorId } from '../../shared/pegolotti'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { waitForConnectorRecipeChange, withConnectorRecipe } from './connector-recipe-runtime'

export async function runConnectorReadOnlyRecipe(
  manifest: PegolottiDeclarativeSupplierManifest,
  id: PegolottiConnectorId
): Promise<PegolottiConnectorRecipeProof> {
  assert.equal(manifest.mode, 'catalogue-read-only')
  assert.equal(manifest.catalogueCoverage, 'partial')
  const invoices = manifest.invoiceImport
  assert(invoices?.mode === 'manual')
  assert.equal(manifest.orderSource, 'invoice')
  const checkout = manifest.checkout
  assert(checkout?.state === 'unavailable')
  const fixture = connectorRecipeFixture(manifest)
  const adapter = createDeclarativeSupplierAdapter(id, manifest, fixture.transport)
  assert.equal(adapter.cart, undefined)
  assert.equal(adapter.openCheckout, undefined)
  return withConnectorRecipe(adapter, async (service, updates) => {
    const snapshot = await service.checkConnection(id)
    assert.equal(snapshot.suppliers[0]?.connectionStatus, 'connected')
    await waitForConnectorRecipeChange(updates, async () => {
      const state = await service.commerce.state(id)
      if (state.status === 'failed') {
        throw new Error('Le catalogue de recette a échoué.')
      }
      return state.status === 'partial' ? state : undefined
    })
    const catalogue = await service.commerce.list(id, '', 0, 10)
    assert.equal(catalogue.state.status, 'partial')
    assert.equal(catalogue.state.partialReason, 'portal-limit')
    assert.equal(catalogue.state.cartAvailable, false)
    assert.deepEqual(
      catalogue.products.map(({ id, name, amountCents, taxBasis }) => ({
        id,
        name,
        amountCents,
        taxBasis
      })),
      [{ id: 'rice-5', name: 'Riz basmati', amountCents: 2100, taxBasis: 'HT' }]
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
    assert(fixture.receivedAll([]), 'La recette a détecté une opération hors lecture.')
    return {
      source: 'fixture',
      session: 'verified',
      scope: 'catalogue-read-only',
      catalogueCoverage: 'partial',
      catalogue: ['references', 'prices'],
      invoices,
      ...(manifest.promotions && { promotions: manifest.promotions }),
      orders: 'invoice',
      cart: [],
      checkout
    }
  })
}
