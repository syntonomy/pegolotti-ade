import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { PegolottiConnectorId } from '../../shared/pegolotti'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { connectorRecipeInvoiceLayout } from './connector-recipe-pdf'
import { invoiceLayoutReadGaps } from './invoice-layout-read-gaps'
import { readInvoiceLayout } from './invoice-layout-reader'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import {
  verifyConnectorRecipeCart,
  waitForConnectorRecipeChange,
  withConnectorRecipe,
  type ConnectorCartRecipeStep
} from './connector-recipe-runtime'
import type { PegolottiService } from './index'
import { runPegolottiOdooRecipe } from './connector-odoo-recipe'
import { verifyDeclarativeConnectorPortalPreview } from './connector-portal-preview-recipe'
import { verifyConnectorCataloguePromotions } from './connector-catalogue-promotion-recipe'
import { verifyConnectorDispatchOffers } from './connector-dispatch-offer-recipe'
import { connectorCheckoutRecipe } from './connector-checkout-recipe'
import { runConnectorReadOnlyRecipe } from './connector-readonly-recipe'
import { connectorRecipeProductMetadata } from './connector-recipe-catalogue'
import { ConnectorRecipeFailure, type ConnectorRecipeStage } from './connector-recipe-diagnostic'

async function verifyCart(
  service: PegolottiService,
  id: PegolottiConnectorId,
  canChangeVariant: boolean
) {
  const initial = [['unrelated', 'olive-oil', 4]] as const
  const variant = {
    action: { kind: 'set-variant', lineId: 'recipe-line', productId: 'rice-10' },
    expected: [...initial, ['recipe-line', 'rice-10', 3]]
  } satisfies ConnectorCartRecipeStep
  const actions = [
    {
      action: { kind: 'add', productId: 'rice-5', quantity: 2 },
      expected: [...initial, ['recipe-line', 'rice-5', 2]]
    },
    {
      action: { kind: 'set-quantity', lineId: 'recipe-line', quantity: 3 },
      expected: [...initial, ['recipe-line', 'rice-5', 3]]
    },
    ...(canChangeVariant ? [variant] : []),
    { action: { kind: 'remove', lineId: 'recipe-line' }, expected: initial }
  ] satisfies ConnectorCartRecipeStep[]
  assert.equal((await service.commerce.state(id)).canChangeVariant, canChangeVariant)
  if (!canChangeVariant) {
    await assert.rejects(service.commerce.prepareCartChange(id, variant.action))
  }
  return verifyConnectorRecipeCart(service, id, initial, actions)
}

/** Only the fixed, in-memory transport can serve the candidate during acceptance. */
export async function runPegolottiConnectorRecipe(
  manifest: PegolottiConnectorManifest
): Promise<PegolottiConnectorRecipeProof> {
  let stage: ConnectorRecipeStage = 'protocol'
  try {
    return await executeConnectorRecipe(manifest, (next) => {
      stage = next
    })
  } catch (error) {
    throw new ConnectorRecipeFailure(stage, error)
  }
}

async function executeConnectorRecipe(
  manifest: PegolottiConnectorManifest,
  mark: (stage: ConnectorRecipeStage) => void
): Promise<PegolottiConnectorRecipeProof> {
  const id: PegolottiConnectorId = `connector-${createHash('sha256').update(manifest.origin).digest('hex').slice(0, 16)}`
  const { invoiceLayout, recipe } = manifest
  if (invoiceLayout) {
    for (const [index, text] of (recipe?.invoiceTexts ?? []).entries()) {
      const gaps = invoiceLayoutReadGaps(readInvoiceLayout(invoiceLayout, text))
      if (gaps.length) {
        throw new Error(
          `La disposition de facture déclarée ne lit pas entièrement recipe.invoiceTexts[${index}] : ${gaps.join(', ')}.`
        )
      }
    }
  }
  if (manifest.version === 2) {
    return runPegolottiOdooRecipe(manifest, id)
  }
  if (manifest.mode === 'catalogue-read-only') {
    return runConnectorReadOnlyRecipe(manifest, id)
  }
  const catalogue = manifest.prestashopCatalogue
  const fixtureManifest =
    catalogue && !manifest.programs?.catalogue
      ? {
          ...manifest,
          prestashopCatalogue: { ...catalogue, categoryPaths: catalogue.categoryPaths.slice(0, 2) }
        }
      : manifest
  const fixture = connectorRecipeFixture(fixtureManifest)
  const checkoutRecipe = connectorCheckoutRecipe(manifest)
  const adapter = createDeclarativeSupplierAdapter(
    id,
    { ...fixtureManifest, invoiceLayout: connectorRecipeInvoiceLayout },
    {
      ...fixture.transport,
      openCheckout: checkoutRecipe.openCheckout
    }
  )
  const preview = manifest.portalPreview
  if (preview?.kind === 'html') {
    verifyDeclarativeConnectorPortalPreview(manifest, await adapter.verifyAccount!())
  }
  const invoices: PegolottiConnectorRecipeProof['invoices'] = manifest.invoiceImport ?? {
    mode: 'portal'
  }
  const metadata = connectorRecipeProductMetadata(manifest)
  return withConnectorRecipe(
    adapter,
    async (active, updates): Promise<PegolottiConnectorRecipeProof> => {
      mark('account')
      const first = await active.checkConnection(id)
      assert.equal(first.suppliers[0]?.connectionStatus, 'connected')
      assert.equal(first.suppliers[0]?.invoiceImport, invoices.mode)
      assert.equal(first.invoices.length, invoices.mode === 'manual' ? 0 : 1)
      mark('documents')
      if (invoices.mode === 'manual') {
        const file = { fileName: 'Facture de recette.pdf', pdf: fixture.pdf }
        assert.equal((await active.importManualInvoices(id, [file])).imported, 1)
        assert.equal((await active.importManualInvoices(id, [file])).duplicates, 1)
      }
      const invoice =
        invoices.mode === 'manual' ? (await active.snapshot()).invoices[0] : first.invoices[0]
      assert(invoice)
      if (invoices.mode === 'manual') {
        assert.equal(invoice.source, 'manual')
      } else {
        assert.equal(invoice.number, 'F-123')
        assert.equal(invoice.totalCents, 4431)
      }
      assert.deepEqual(
        Buffer.from(await active.supplierInvoiceDocument(id, invoice.id)),
        fixture.pdf
      )

      mark('catalogue')
      const analysis = await waitForConnectorRecipeChange(updates, async () => {
        const state = (await active.commerce.state(id)).status
        if (state === 'failed' || state === 'partial') {
          throw fixture.incompleteCatalogue()
        }
        return state === 'complete'
          ? ((await active.supplierInvoiceAnalysis(id, invoice.id)) ?? undefined)
          : undefined
      })
      assert.equal(analysis.status, 'complete')
      assert.equal(analysis.documentType, 'invoice')
      assert.equal(analysis.number, 'F-123')
      assert.equal(analysis.totalHtCents, 4200)
      assert.equal(analysis.totalTtcCents, 4431)
      assert.deepEqual(
        analysis.lines.map(({ reference, quantity, totalCents }) => [
          reference,
          quantity,
          totalCents
        ]),
        [['RIZ-5', 2, 4200]]
      )

      const firstProduct = manifest.prestashopCart ? '101:5' : 'rice-5'
      const secondProduct = manifest.prestashopCart ? '101:10' : 'rice-10'
      mark('catalogue')
      const catalogue = await active.commerce.list(id, '', 0, 10)
      assert.equal(catalogue.total, 2)
      assert.deepEqual(
        catalogue.products
          .map((product) => ({
            id: product.id,
            reference: product.reference,
            amountCents: product.amountCents,
            taxBasis: product.taxBasis,
            ...metadata.project(product)
          }))
          .sort((a, b) => a.reference!.localeCompare(b.reference!)),
        [
          {
            id: secondProduct,
            reference: 'RIZ-10',
            amountCents: 3900,
            taxBasis: 'HT',
            ...metadata.project({
              variantGroupId: 'rice',
              packaging: 'Sac de 10 kg',
              minQuantity: 1,
              quantityStep: 1,
              attributes: [{ name: 'Origine', value: 'Inde' }]
            })
          },
          {
            id: firstProduct,
            reference: 'RIZ-5',
            amountCents: 2100,
            taxBasis: 'HT',
            ...metadata.project({
              variantGroupId: 'rice',
              packaging: 'Sac de 5 kg',
              minQuantity: 1,
              quantityStep: 1,
              attributes: [{ name: 'Origine', value: 'Inde' }]
            })
          }
        ]
      )
      const { orders } = await active.snapshot()
      assert.equal(orders?.length, 1)
      const order = orders?.[0]
      assert.equal(order?.source, manifest.orderSource)
      const product = order?.lines[0]
      if (manifest.orderSource === 'portal') {
        assert.equal(order?.reference, 'BC-71')
        assert.equal(product?.reference, 'RIZ-10')
        assert.equal(product?.catalogueMatch?.status, 'matched')
        assert.equal(product.catalogueMatch.productId, secondProduct)
      } else {
        assert.equal(order?.sourceInvoiceId, invoice.id)
        assert.equal(product?.reference, 'RIZ-5')
        assert.equal(product?.catalogueMatch?.status, 'matched')
        assert.equal(product.catalogueMatch.productId, firstProduct)
      }

      mark('cart')
      const actions = fixture.prestaCart
        ? await verifyConnectorRecipeCart(
            active,
            id,
            fixture.prestaCart.initial,
            fixture.prestaCart.steps
          )
        : await verifyCart(active, id, !manifest.cartVariants)
      mark('checkout')
      const checkout = await checkoutRecipe.verify(adapter)
      mark('promotions')
      await verifyConnectorCataloguePromotions(
        active,
        id,
        fixture,
        manifest.promotions,
        firstProduct,
        secondProduct
      )
      if (manifest.dispatchOffer) {
        mark('offer')
        await verifyConnectorDispatchOffers(active.commerce, id, firstProduct, secondProduct)
      }
      mark('requests')
      fixture.verifyRequests(actions)
      return {
        source: 'fixture',
        session: 'verified',
        catalogue: [
          'pagination',
          'references',
          'variants',
          ...(metadata.packaging ? (['packaging'] as const) : []),
          'prices',
          ...(metadata.attributes ? (['attributes'] as const) : [])
        ],
        invoices,
        ...(manifest.promotions && { promotions: manifest.promotions }),
        ...(manifest.dispatchOffer && { dispatchOffer: 'recipe-verified' as const }),
        orders: manifest.orderSource,
        cart: ['read', ...new Set(actions)],
        ...(checkout && { checkout }),
        ...(manifest.cartVariants && { cartVariants: manifest.cartVariants }),
        ...(manifest.orderEntry && { orderEntry: manifest.orderEntry }),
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
