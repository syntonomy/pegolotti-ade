import { expect, it } from 'vitest'
import { readEasyCmdOrderLines } from './easycmd-order-detail'
import { parseHtml } from './supplier-html'

it('prices each line from its HT total when the portal prints no unit price', () => {
  const lines = readEasyCmdOrderLines(
    parseHtml(`<table>
      <tr><th>Article</th><th>Quantité</th><th>Total HT €</th></tr>
      <tr><td>BOBINE THERMIQUE</td><td>3</td><td>13,47</td></tr>
      <tr><td>CAFE GRAINS</td><td>3</td><td>10,00</td></tr>
      <tr><td>SUCRE</td><td>0</td><td>0,00</td></tr>
    </table>`)
  )

  expect(
    lines?.map(({ unitPriceCents, unitPriceDecimal, totalCents }) => [
      unitPriceCents,
      unitPriceDecimal,
      totalCents
    ])
  ).toEqual([
    [449, undefined, 1347],
    [null, '3.333333', 1000],
    [null, undefined, 0]
  ])
})
