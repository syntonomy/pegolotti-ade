import { expect, it } from 'vitest'
import { parseHtml, elements } from './supplier-html'
import { readPrestaShopQuantityRules } from './prestashop-quantity-rules'

it('reads declared minimum and step without treating the starting quantity as a constraint', () => {
  const [constrained, initialOnly] = elements(
    parseHtml('<input name="qty" min="2" step="5" value="7"><input name="qty" value="5">'),
    (node) => node.tagName === 'input'
  )
  expect(readPrestaShopQuantityRules(constrained, '3')).toEqual({
    minQuantity: 7,
    quantityStep: 5
  })
  expect(readPrestaShopQuantityRules(initialOnly)).toEqual({})
  expect(readPrestaShopQuantityRules(initialOnly, '5')).toEqual({ minQuantity: 5 })
})
