import assert from 'node:assert/strict'
import type { PegolottiConnectorId } from '../../shared/pegolotti'
import type { PegolottiOdooSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import { createOdooSupplierAdapter } from './odoo-supplier-adapter'
import { connectorOdooRecipeFixture } from './connector-odoo-recipe-fixture'
import { verifyOdooConnectorPortalPreview } from './connector-portal-preview-recipe'
import { connectorCheckoutRecipe } from './connector-checkout-recipe'
import {
  verifyConnectorRecipeCart,
  waitForConnectorRecipeChange,
  withConnectorRecipe
} from './connector-recipe-runtime'

export async function runPegolottiOdooRecipe(
  manifest: PegolottiOdooSupplierManifest,
  id: PegolottiConnectorId
): Promise<PegolottiConnectorRecipeProof> {
  const fixture = connectorOdooRecipeFixture(manifest)
  const checkoutRecipe = connectorCheckoutRecipe(manifest)
  // The fixed fixture prints Odoo's stock report; a declared layout is proven by recipe.invoiceTexts.
  const adapter = createOdooSupplierAdapter({ ...manifest, invoiceLayout: undefined }, id, {
    ...fixture.transport,
    openCheckout: checkoutRecipe.openCheckout
  })
  const preview = manifest.portalPreview
  if (preview?.kind === 'odoo') {
    const page = await fixture.transport.read(manifest.routes.catalogue)
    verifyOdooConnectorPortalPreview(manifest, await page.text(), await adapter.verifyAccount!())
  }
  return withConnectorRecipe(
    adapter,
    async (service, updates): Promise<PegolottiConnectorRecipeProof> => {
      const first = await service.checkConnection(id)
      assert.equal(first.suppliers[0]?.connectionStatus, 'connected')
      assert.equal(first.invoices.length, 1)
      const invoice = first.invoices[0]!
      assert.equal(invoice.number, 'F-123')
      assert.equal(invoice.totalCents, 4431)
      assert.deepEqual(
        Buffer.from(await service.supplierInvoiceDocument(id, invoice.id)),
        fixture.pdf
      )

      const analysis = await waitForConnectorRecipeChange(updates, async () => {
        const state = (await service.commerce.state(id)).status
        if (state === 'failed' || state === 'partial') {
          throw new Error('Le catalogue Odoo de recette est incomplet.')
        }
        return state === 'complete'
          ? ((await service.supplierInvoiceAnalysis(id, invoice.id)) ?? undefined)
          : undefined
      })
      assert.equal(analysis.status, 'complete')
      assert.deepEqual([analysis.totalHtCents, analysis.totalTtcCents], [4200, 4431])

      const products = (await service.commerce.list(id, '', 0, 10)).products
      assert.deepEqual(
        products
          .map(({ id: product, reference, amountCents, taxBasis }) => [
            product,
            reference,
            amountCents,
            taxBasis
          ])
          .sort(),
        [
          ['141', 'RIZ-5', 2100, 'HT'],
          ['142', 'RIZ-10', 3900, 'HT']
        ]
      )
      const orders = (await service.snapshot()).orders ?? []
      assert.equal(orders.length, 1)
      const order = orders[0]!
      const item = order.lines[0]
      assert.equal(order.source, 'invoice')
      assert.equal(order.sourceInvoiceId, invoice.id)
      assert(item?.catalogueMatch?.status === 'matched')
      assert.deepEqual(
        [item.reference, item.quantity, item.catalogueMatch.productId],
        ['RIZ-5', 2, '141']
      )

      const original = [['811', '401', 4]] as const
      const actions = await verifyConnectorRecipeCart(service, id, original, [
        {
          action: { kind: 'add', productId: '141', quantity: 2 },
          expected: [...original, ['837', '141', 2]]
        },
        {
          action: { kind: 'set-quantity', lineId: '837', quantity: 3 },
          expected: [...original, ['837', '141', 3]]
        },
        { action: { kind: 'remove', lineId: '837' }, expected: original }
      ])
      const checkout = await checkoutRecipe.verify(adapter)
      fixture.verifyRequests()
      return {
        source: 'fixture',
        session: 'verified',
        catalogue: ['pagination', 'references', 'prices'],
        invoices: { mode: 'portal' },
        orders: 'invoice',
        cart: ['read', ...actions],
        ...(checkout && { checkout }),
        ...(preview && {
          portalPreview:
            preview.kind === 'unsupported'
              ? { status: 'unsupported', reason: preview.reason }
              : { status: 'recipe-verified' }
        })
      }
    }
  )
}
