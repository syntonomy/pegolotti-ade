import { expect, it } from 'vitest'
import { evaluateSupplierOrderRequirement } from './supplier-order-requirement-evaluation'

it('leaves a minimum named on a parent category to the portal when lines carry only leaf categories', () => {
  const condition = evaluateSupplierOrderRequirement(
    {
      id: 'parent-minimum',
      kind: 'minimum-quantity',
      minimum: 30,
      unit: 'articles',
      scope: { kind: 'category', category: 'Épicerie fine' },
      sourceUrl: 'https://fournisseur.example/panier'
    },
    {
      lines: [
        { id: 'a', productId: 'a', name: 'Huile', quantity: 12, category: 'Huiles' },
        { id: 'b', productId: 'b', name: 'Vinaigre', quantity: 4, category: 'Vinaigres' }
      ]
    },
    '2026-12-14T09:00:00.000Z'
  )

  expect(condition).toMatchObject({ current: null, blocksCheckout: false })
})
