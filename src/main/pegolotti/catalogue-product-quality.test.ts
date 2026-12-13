import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { initializeSupplierSchema } from './supplier-schema'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { SupplierCarts } from './supplier-carts'

it('keeps contradictory packaging commandable while saving its warning and withholding an automatic conversion', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('bullays')
    catalogue.commitPage('bullays', scanId, {
      products: [
        {
          id: 'mozzarella',
          name: 'Mozzarella',
          format: '12 kg',
          packaging: '5 sachets de 2 kg',
          attributes: [{ name: 'Poids net du colis', value: '12 kg' }],
          unit: 'colis',
          amountCents: 5499,
          taxBasis: 'HT',
          priceBasis: 'pack',
          availability: 'available'
        }
      ],
      nextCursor: null
    })
    const product = catalogue.product('bullays', 'mozzarella')!
    expect(product).toMatchObject({
      amountCents: 5499,
      format: '12 kg',
      packaging: '5 sachets de 2 kg',
      qualityIssues: [{ code: 'pack-quantity-conflict' }]
    })
    expect(catalogue.progress('bullays').qualityWarningCount).toBe(1)
    expect(catalogue.list('bullays', '', 0, 30, { qualityIssuesOnly: true }).total).toBe(1)
    expect(catalogueStorePackQuantity(product, 'kg')).toBeNull()
    let cart: PegolottiSupplierCart = { supplierId: 'bullays', lines: [] }
    const adapter: SupplierAdapter = {
      id: 'bullays',
      name: 'Grossiste',
      description: '',
      cart: {
        read: async () => cart,
        change: async (_account, change) => {
          if (change.kind !== 'add') {
            throw new Error('Unexpected change')
          }
          cart = {
            supplierId: 'bullays',
            lines: [
              {
                id: 'line',
                productId: 'mozzarella',
                name: 'Mozzarella',
                quantity: change.quantity
              }
            ]
          }
          return cart
        }
      }
    }
    const carts = new SupplierCarts(
      catalogue,
      () => adapter,
      async () => 'account',
      () => false
    )
    await expect(
      carts.setCatalogueCartQuantity(
        'bullays',
        { productId: 'mozzarella', quantity: 1 },
        'restaurant',
        () => {}
      )
    ).resolves.toMatchObject({ lines: [{ productId: 'mozzarella', quantity: 1 }] })
  } finally {
    db.close()
  }
})

it.each([
  {
    id: 'uninterpreted-pack',
    format: '33 cl',
    packaging: '24 / pack',
    amountCents: 1149,
    availability: 'available' as const,
    targetUnit: 'l' as const,
    expected: null
  },
  {
    id: 'milk',
    format: '1 L',
    packaging: '6 briques de 1 L',
    targetUnit: 'l' as const,
    expected: 6
  },
  {
    id: 'steak',
    format: '48 × 100 g',
    packaging: '48 steaks de 100 g',
    targetUnit: 'kg' as const,
    unit: 'colis',
    expected: 4.8,
    amountCents: 4000,
    priceBasis: 'pack' as const,
    taxBasis: 'HT' as const,
    fulfillment: 'delivery' as const,
    prices: [
      {
        fulfillment: 'delivery' as const,
        amountCents: 833,
        priceBasis: 'kg' as const,
        taxBasis: 'HT' as const
      }
    ]
  },
  {
    id: 'nested-pack',
    format: '250 g',
    packaging: '2 packs de 6 unités de 250 g',
    targetUnit: 'kg' as const,
    expected: 3
  },
  {
    id: 'counted-steak-pack',
    format: '48 × 100 g',
    packaging: '48 pièces',
    targetUnit: 'kg' as const,
    expected: 4.8
  },
  {
    id: 'structured-pack',
    identity: { containedUnits: 12 },
    attributes: [
      { name: 'PCB (sous-colis par colis)', value: '2' },
      { name: 'SPCB (unités par sous-colis)', value: '6' },
      { name: 'Unités par colis', value: '12' },
      { name: 'Quantité unitaire', value: '250 g' }
    ],
    targetUnit: 'kg' as const,
    expected: 3
  },
  {
    id: 'ambiguous-pack',
    format: '250 g',
    attributes: [
      { name: 'SPCB', value: '6' },
      { name: 'Prix affiché', value: '8,33' }
    ],
    targetUnit: 'kg' as const,
    expected: null
  }
])(
  'normalizes the clear sale unit for $id without flagging a unit/pack difference or cent rounding',
  (sample) => {
    const db = new Database(':memory:')
    try {
      initializeSupplierSchema(db)
      db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
      const catalogue = new SupplierCatalogueProducts((work) => work(db))
      const { scanId } = catalogue.begin('bullays')
      const { targetUnit, expected, ...article } = sample
      catalogue.commitPage('bullays', scanId, {
        products: [{ ...article, name: sample.id }],
        nextCursor: null
      })
      const product = catalogue.product('bullays', sample.id)!
      expect(product.qualityIssues).toBeUndefined()
      if (sample.id === 'uninterpreted-pack') {
        expect(product).toMatchObject({ amountCents: 1149, availability: 'available' })
      }
      expect(catalogueStorePackQuantity(product, targetUnit)).toBe(expected)
      expect(catalogue.progress('bullays').qualityWarningCount).toBe(0)
    } finally {
      db.close()
    }
  }
)

it('compares a reported unit price only in the same fulfillment and tax context', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('bullays')
    const product: SupplierCatalogueProduct = {
      id: 'steak',
      name: 'Steaks',
      unit: 'colis',
      format: '48 × 100 g',
      amountCents: 4000,
      priceBasis: 'pack',
      taxBasis: 'HT',
      fulfillment: 'delivery',
      prices: [{ fulfillment: 'delivery', amountCents: 933, priceBasis: 'kg', taxBasis: 'HT' }]
    }
    catalogue.commitPage('bullays', scanId, {
      products: [
        product,
        {
          ...product,
          id: 'other-context',
          prices: [{ fulfillment: 'pickup', amountCents: 933, priceBasis: 'kg', taxBasis: 'TTC' }]
        }
      ],
      nextCursor: null
    })
    expect(catalogue.product('bullays', 'steak')?.qualityIssues?.map(({ code }) => code)).toEqual([
      'unit-price-conflict'
    ])
    expect(catalogue.product('bullays', 'other-context')?.qualityIssues).toBeUndefined()
    const previous = catalogue.product('bullays', 'steak')!
    expect(catalogue.progress('bullays').qualityWarningCount).toBe(1)
    catalogue.recordDispatchObservation(previous, {
      ...previous,
      prices: [{ fulfillment: 'delivery', amountCents: 833, priceBasis: 'kg', taxBasis: 'HT' }]
    })
    expect(catalogue.progress('bullays').qualityWarningCount).toBe(0)
    expect(catalogue.list('bullays', '', 0, 30, { qualityIssuesOnly: true }).total).toBe(0)
  } finally {
    db.close()
  }
})

it('retains a warning when the explicit format and sale packaging disagree on their piece count', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('bullays')
    catalogue.commitPage('bullays', scanId, {
      products: [{ id: 'steak', name: 'Steaks', format: '48 × 100 g', packaging: '24 pièces' }],
      nextCursor: null
    })
    const product = catalogue.product('bullays', 'steak')!
    expect(product.qualityIssues?.map(({ code }) => code)).toEqual(['pack-quantity-conflict'])
    expect(catalogueStorePackQuantity(product, 'kg')).toBeNull()
  } finally {
    db.close()
  }
})

it('preserves both contradictory contained-unit declarations without inventing a sale quantity', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('bullays')
    catalogue.commitPage('bullays', scanId, {
      products: [
        {
          id: 'water',
          name: 'Eau',
          amountCents: 1200,
          availability: 'available',
          identity: { containedUnits: 12 },
          attributes: [
            { name: 'Unités par colis', value: '6' },
            { name: 'Quantité unitaire', value: '1 L' }
          ]
        }
      ],
      nextCursor: null
    })
    const product = catalogue.product('bullays', 'water')!
    expect(product).toMatchObject({
      amountCents: 1200,
      availability: 'available',
      qualityIssues: [
        {
          code: 'pack-quantity-conflict',
          sources: expect.arrayContaining([
            { name: 'Unités contenues', value: '12' },
            { name: 'Unités par colis', value: '6' }
          ])
        }
      ]
    })
    expect(catalogueStorePackQuantity(product, 'l')).toBeNull()
    expect(catalogue.progress('bullays').qualityWarningCount).toBe(1)
  } finally {
    db.close()
  }
})
