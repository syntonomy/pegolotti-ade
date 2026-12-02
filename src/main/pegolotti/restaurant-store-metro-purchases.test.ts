import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from './supplier-storage'

it('uses net contents and physical counts when exact catalogue offers arrive after the purchases', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-purchase-packs-'))
  try {
    const storage = new SupplierStorage(root, [
      {
        id: 'metro',
        name: 'METRO',
        description: '',
        invoiceImport: 'portal',
        orderSource: 'invoice'
      },
      {
        id: 'halal-food-service',
        name: 'HFS',
        description: '',
        invoiceImport: 'manual',
        orderSource: 'portal'
      }
    ])
    const purchases = [
      {
        reference: '2499853',
        gtin: '03573972015336',
        name: '25 VERRE REUTILISABLE 33CL'
      },
      {
        reference: '3136785',
        gtin: '04337182261797',
        name: 'PAVE SAUMON AP 5X150G MC GGN'
      },
      {
        reference: '1530088',
        gtin: '03045320104752',
        name: 'JUS ANDROS 1,5L POMME'
      }
    ]
    storage.importManualInvoices('metro', [
      { fileName: 'commandes.pdf', pdf: Buffer.from('%PDF-1.4\n%%EOF\n') }
    ])
    const [invoiceId] = storage.pendingInvoiceIds('metro', 1)
    storage.saveInvoiceAnalysis('metro', invoiceId!, {
      number: 'F1',
      issuedOn: '2026-01-09',
      documentType: 'invoice',
      status: 'complete',
      totalHtCents: 3000,
      totalTtcCents: null,
      lines: purchases.map((purchase) => ({
        ...purchase,
        page: 1,
        quantity: 2,
        printedPackQuantity: '1',
        unitPriceCents: 500,
        totalCents: 1000,
        taxBasis: 'HT'
      }))
    })
    const bags = { name: 'Sacs-poubelle grand 140L x 100', reference: 'emb15' }
    const order = storage.beginRun('halal-food-service', 'order-run', 'manual')!
    storage.completeRun(
      'halal-food-service',
      'order-run',
      order,
      {
        invoices: [],
        prices: [],
        orders: [
          {
            id: 'order',
            reference: 'B1',
            orderedOn: '2026-01-09',
            status: 'Livré',
            totalCents: 1700,
            currency: 'EUR',
            detailsStatus: 'available',
            lines: [
              {
                ...bags,
                quantity: 1,
                unitPriceCents: 1700,
                totalCents: 1700,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      },
      '2026-01-09'
    )
    const store = storage.restaurantStore
    const [cups, salmon, juice, sacks] = [
      'verre reutilisable',
      'pave saumon',
      'jus andros',
      'sacs-poubelle grand'
    ].map((query) => store.listProducts(query)[0]!.id)
    const scan = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', scan.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'cups',
          reference: '249985',
          name: 'Solia Verre réutilisable transparent 30-33 cl x 25',
          category: 'Non alimentaire / Gobelet jetable',
          packaging: '1 Pièce',
          attributes: [{ name: 'GTIN', value: '3573972015336' }]
        },
        {
          id: 'salmon',
          reference: '313678',
          name: 'Pavé de saumon 5 x 150 g',
          packaging: '1 Pièce',
          attributes: [{ name: 'GTIN', value: '4337182261797' }]
        },
        {
          id: 'juice',
          reference: '153008',
          name: 'Andros Jus Pomme 1 L',
          packaging: '1 Pièce',
          attributes: [{ name: 'GTIN', value: '3045320104752' }]
        }
      ]
    })
    const hfsScan = storage.catalogueProducts.begin('halal-food-service')
    storage.catalogueProducts.commitPage('halal-food-service', hfsScan.scanId, {
      nextCursor: null,
      products: [{ ...bags, id: 'bags', packaging: '100 Pièces', category: 'Emballages' }]
    })
    expect(store.product(cups)?.product).toMatchObject({ id: cups, unit: 'piece' })
    expect(store.product(cups)?.offers).toMatchObject([
      { supplierProductId: 'cups', quantityPerPack: 25, provenance: 'purchase' }
    ])
    expect(store.product(salmon)?.offers).toMatchObject([
      { supplierProductId: 'salmon', quantityPerPack: 0.75, provenance: 'purchase' }
    ])
    expect(store.product(juice)?.offers).toEqual([])
    expect(store.product(sacks)?.product).toMatchObject({ id: sacks, unit: 'piece' })
    expect(store.product(sacks)?.offers).toMatchObject([
      { supplierProductId: 'bags', quantityPerPack: 100, provenance: 'purchase' }
    ])
    expect(
      store.purchaseStatistics('all').products.find(({ product }) => product.id === cups)
    ).toMatchObject({ quantity: 50 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
