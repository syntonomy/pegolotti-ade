import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'

it('reuses one purchased article before importing distinct supplier references from orders and invoices', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-commercial-identity-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, [
      {
        id: 'halal-food-service',
        name: 'Fournisseur A',
        description: '',
        orderSource: 'portal',
        invoiceImport: 'manual'
      },
      {
        id: 'metro',
        name: 'Fournisseur B',
        description: '',
        orderSource: 'invoice',
        invoiceImport: 'manual'
      }
    ])
    const first = storage.catalogueProducts.begin('halal-food-service')
    storage.catalogueProducts.commitPage('halal-food-service', first.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'slim-a',
          reference: 'CH-A',
          name: 'Coca Cola Cherry SLIM 24 x 33cl',
          brand: 'Coca Cola',
          packaging: '24 / pack Origine : Allemagne',
          format: '33cl',
          attributes: [
            {
              name: 'Description longue',
              value:
                'La boisson classique halal sans alcool Coca Cola CHERRY est chez halal Food service'
            }
          ],
          amountCents: 1350,
          taxBasis: 'HT'
        }
      ]
    })
    const second = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', second.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'can-b',
          reference: 'CH-B',
          name: 'COCA COLA CHERRY BTE 33CL X24',
          amountCents: 1800,
          taxBasis: 'HT',
          attributes: [{ name: 'Code-barres', value: '5449000214942' }]
        },
        {
          id: 'slim-b',
          reference: 'CH-C',
          name: 'COCA COLA CHERRY SLIM UE 33CL X24',
          amountCents: 1224,
          taxBasis: 'HT',
          attributes: [{ name: 'Code-barres', value: '5449000233165' }]
        }
      ]
    })
    const run = storage.beginRun('halal-food-service', 'portal-import', 'manual')!
    storage.completeRun(
      'halal-food-service',
      'portal-import',
      run,
      {
        invoices: [],
        prices: [],
        orders: [
          {
            id: 'order-a',
            reference: 'ORDER-A',
            orderedOn: '2026-11-20',
            status: 'Livré',
            detailsStatus: 'available',
            totalCents: 5400,
            currency: 'EUR',
            lines: [
              {
                name: 'Coca Cola Cherry SLIM 24 x 33cl',
                reference: 'CH-A',
                quantity: 4,
                unitPriceCents: 1350,
                totalCents: 5400,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      },
      '2026-11-21'
    )
    const store = storage.restaurantStore
    const [article] = store.listProducts()
    expect(article).toMatchObject({ unit: 'l' })
    expect(store.listProducts()).toHaveLength(1)
    db = new Database(join(root, 'suppliers.sqlite3'))
    for (const invoice of [
      {
        number: 'INVOICE-B',
        name: 'COCA COLA CHERRY BTE 33CL X24',
        reference: 'CH-B',
        gtin: '05449000214942',
        quantity: 3,
        unitPriceCents: 1800,
        totalCents: 5400,
        expectedReferences: ['can-b', 'slim-a']
      },
      {
        number: 'INVOICE-C',
        name: 'COCA COLA CHERRY SLIM UE 33CL X24',
        reference: 'CH-C',
        gtin: '05449000233165',
        quantity: 1,
        unitPriceCents: 1224,
        totalCents: 1224,
        expectedReferences: ['can-b', 'slim-a', 'slim-b']
      }
    ]) {
      storage.importManualInvoices('metro', [
        {
          fileName: `${invoice.number}.pdf`,
          pdf: Buffer.from(`%PDF-1.4\n% ${invoice.number}\n%%EOF\n`)
        }
      ])
      const [invoiceId] = storage.pendingInvoiceIds('metro', 1)
      storage.saveInvoiceAnalysis('metro', invoiceId!, {
        number: invoice.number,
        issuedOn: '2026-11-20',
        documentType: 'invoice',
        status: 'complete',
        totalHtCents: invoice.totalCents,
        totalTtcCents: null,
        lines: [
          {
            page: 1,
            name: invoice.name,
            reference: invoice.reference,
            gtin: invoice.gtin,
            quantity: invoice.quantity,
            unitPriceCents: invoice.unitPriceCents,
            totalCents: invoice.totalCents,
            taxBasis: 'HT'
          }
        ]
      })
      expect(store.listProducts().map(({ id }) => id)).toEqual([article!.id])
      expect(
        store
          .product(article!.id)
          ?.offers.map(({ supplierProductId }) => supplierProductId)
          .sort()
      ).toEqual(invoice.expectedReferences)
      expect(db.prepare('SELECT id,mergedInto FROM restaurantProducts').all()).toEqual([
        { id: article!.id, mergedInto: null }
      ])
    }
    expect(
      store
        .product(article!.id)
        ?.offers.map(({ offerWhenLinked }) => ({
          reference: offerWhenLinked.reference,
          price: offerWhenLinked.amountCents,
          gtin:
            offerWhenLinked.attributes?.find(({ name }) => name === 'Code-barres')?.value ?? null
        }))
        .sort((a, b) => a.reference!.localeCompare(b.reference!))
    ).toEqual([
      { reference: 'CH-A', price: 1350, gtin: null },
      { reference: 'CH-B', price: 1800, gtin: '5449000214942' },
      { reference: 'CH-C', price: 1224, gtin: '5449000233165' }
    ])
    const statistics = store.purchaseStatistics('all', article!.id)
    expect(statistics.products).toMatchObject([{ purchases: 3, amountHtCents: 12024 }])
    expect(
      statistics.products[0]?.evidence
        .flatMap(
          ({ lines }) =>
            lines?.map(({ originalLine }) => ({
              reference: originalLine?.reference,
              quantity: originalLine?.quantity,
              unitPriceCents: originalLine?.unitPriceCents,
              totalCents: originalLine?.totalCents,
              gtin: originalLine?.gtin ?? null
            })) ?? []
        )
        .sort((a, b) => a.reference!.localeCompare(b.reference!))
    ).toEqual([
      { reference: 'CH-A', quantity: 4, unitPriceCents: 1350, totalCents: 5400, gtin: null },
      {
        reference: 'CH-B',
        quantity: 3,
        unitPriceCents: 1800,
        totalCents: 5400,
        gtin: '05449000214942'
      },
      {
        reference: 'CH-C',
        quantity: 1,
        unitPriceCents: 1224,
        totalCents: 1224,
        gtin: '05449000233165'
      }
    ])
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it.each([
  {
    names: ['Coca Cola Cherry 24 x 33 cl', 'Pepsi Cherry 24 x 33 cl'],
    brands: ['Coca Cola', 'Pepsi'],
    articles: 2
  },
  {
    names: ['Eau de source 24 x 50 cl', 'Eau de source 24 x 50 cl'],
    brands: [undefined, undefined],
    articles: 1
  }
])(
  'keeps brand conflicts separate while retaining shared GTIN reuse ($articles articles)',
  ({ names, brands, articles }) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-gtin-conflict-'))
    const suppliers = ['bullays', 'metro'] as const
    try {
      const storage = new SupplierStorage(
        root,
        suppliers.map((id) => ({ id, name: id, description: '' }))
      )
      for (const [index, supplierId] of suppliers.entries()) {
        const { scanId } = storage.catalogueProducts.begin(supplierId)
        storage.catalogueProducts.commitPage(supplierId, scanId, {
          nextCursor: null,
          products: [
            {
              id: 'item',
              reference: 'ITEM',
              name: names[index]!,
              brand: brands[index],
              attributes: [{ name: 'GTIN', value: '5449000214942' }]
            }
          ]
        })
        const runId = `run-${supplierId}`
        const revision = storage.beginRun(supplierId, runId, 'manual')!
        storage.completeRun(
          supplierId,
          runId,
          revision,
          {
            invoices: [],
            prices: [],
            orders: [
              {
                id: 'order',
                reference: 'ORDER',
                orderedOn: '2026-11-20',
                status: 'Livré',
                detailsStatus: 'available',
                totalCents: 1200,
                currency: 'EUR',
                lines: [
                  {
                    name: names[index]!,
                    reference: 'ITEM',
                    gtin: '05449000214942',
                    quantity: 1,
                    unitPriceCents: 1200,
                    totalCents: 1200,
                    taxBasis: 'HT'
                  }
                ]
              }
            ]
          },
          '2026-11-21'
        )
      }
      const imported = storage.restaurantStore.catalogueProductTarget('metro', 'item')
      expect(imported).not.toBeNull()
      expect(storage.restaurantStore.listProducts()).toHaveLength(articles)
      storage.restaurantStore.invalidatePurchases()
      expect(storage.restaurantStore.listProducts()).toHaveLength(articles)
      expect(
        new SupplierStorage(
          root,
          suppliers.map((id) => ({ id, name: id, description: '' }))
        ).restaurantStore.listProducts()
      ).toHaveLength(articles)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
