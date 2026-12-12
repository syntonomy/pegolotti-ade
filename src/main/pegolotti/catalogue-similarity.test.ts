import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { catalogueGraphNode, catalogueSimilarityEdges } from './catalogue-similarity'

function product(
  supplierId: string,
  id: string,
  name: string,
  extra: Partial<PegolottiCatalogueProduct> = {}
): PegolottiCatalogueProduct {
  return {
    supplierId: supplierId as PegolottiLiveSupplierId,
    id,
    name,
    observedAt: '2026-12-01T00:00:00.000Z',
    ...extra
  }
}

it('links catalogue products by shared EAN, then by name, and keeps different products apart', () => {
  const products = [
    product('a', '1', 'COCA COLA SLIM BTE 33CL X24', {
      identity: { tradeItemGtin: '5449000214928' }
    }),
    product('b', '2', 'Soda cola canette 24 x 33 cl', {
      identity: { tradeItemGtin: '5449000214928' }
    }),
    product('a', '3', 'TIRAMISU NUTELLA'),
    product('b', '4', 'NUTELLA 1KG'),
    product('b', '5', 'Tiramisu Nutella x12'),
    product('a', '6', 'Sauce samourai 1L'),
    product('b', '7', 'SAUCE SAMOURAI 1 L')
  ]
  const nodes = products.map(catalogueGraphNode)
  const links = catalogueSimilarityEdges(products, nodes).map(({ source, target, kind }) =>
    [products[source]!.id, products[target]!.id, kind].join(':')
  )

  expect(nodes[0]!.content).toEqual({ unit: 'l', amount: 7.92 })
  expect(links).toContain('1:2:same')
  expect(links).toContain('3:5:equivalent')
  expect(links).toContain('6:7:same')
  expect(links.filter((link) => /\b(3:4|4:3):(same|equivalent|substitute)\b/.test(link))).toEqual(
    []
  )
})
