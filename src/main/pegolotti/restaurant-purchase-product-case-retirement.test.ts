import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from './supplier-storage'

it('retires all repeated import lines after one attachment so another family can be reviewed', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-retirement-'))
  const supplier = 'halal-food-service'
  try {
    const storage = new SupplierStorage(root, [
      { id: supplier, name: 'Fournisseur', description: '', orderSource: 'portal' }
    ])
    const existing = storage.restaurantStore.createProduct({
      name: 'Sauce tomate maison',
      unit: 'kg'
    })
    const { scanId } = storage.catalogueProducts.begin(supplier)
    storage.catalogueProducts.commitPage(supplier, scanId, {
      nextCursor: null,
      products: [
        { id: 'sauce', reference: 'S-1', name: 'Sauce tomate basilic 1 kg', packaging: '1 kg' }
      ]
    })
    const purchases = [
      ...Array.from({ length: 9 }, (_, index) => ({
        id: `duplicate-${index}`,
        reference: `DUP-${index}`,
        name: 'Sauce tomate basilic 1 kg',
        productReference: 'S-1'
      })),
      {
        id: 'other-family',
        reference: 'OTHER',
        name: 'Sauce tomate poivron 1 kg',
        productReference: 'Z-9'
      }
    ]
    const revision = storage.beginRun(supplier, 'import', 'manual')!
    storage.completeRun(
      supplier,
      'import',
      revision,
      {
        prices: [],
        invoices: [],
        orders: purchases.map(({ id, reference, name, productReference }) => ({
          id,
          reference,
          orderedOn: '2026-12-10',
          status: null,
          totalCents: 250,
          currency: 'EUR',
          detailsStatus: 'available',
          source: 'portal',
          lines: [
            {
              name,
              reference: productReference,
              quantity: 1,
              unitPriceCents: 250,
              totalCents: 250,
              taxBasis: 'HT'
            }
          ]
        }))
      },
      '2026-12-10T10:00:00.000Z'
    )
    storage.restaurantStore.reconcilePurchases()
    const captureImports = () => {
      let more = true
      while (more) {
        more = storage.orderCatalogueCases.captureChanges([supplier], 8).more
      }
    }
    captureImports()
    const first = storage.orderCatalogueCases
      .listPendingRefs([supplier], 20)
      .refs.find((ref) => storage.orderCatalogueCases.read(ref)?.orderReference === 'DUP-0')!
    expect(
      storage.orderCatalogueCases.recordResult(first, 'products', {
        kind: 'store-product',
        target: { kind: 'existing', productId: existing.id },
        evidence:
          'Ces achats répétés sont la même référence de sauce déjà utilisée pour cet article.'
      })
    ).toMatchObject({ status: 'recorded' })
    storage.restaurantStore.reconcilePurchases()
    captureImports()
    const next = storage.orderCatalogueCases.reserveReviewDelivery(
      [supplier],
      {
        botId: 'products',
        workspaceId: 'workspace',
        sessionId: 'native-import'
      },
      () => 'Examiner la famille suivante.'
    )
    expect(next && storage.orderCatalogueCases.read(next.ref)?.orderReference).toBe('OTHER')
    expect(storage.restaurantStore.listProducts().map(({ name }) => name)).toEqual([
      'Sauce tomate maison'
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
