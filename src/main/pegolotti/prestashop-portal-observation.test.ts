import { expect, it } from 'vitest'
import { describeConnectorPortalDocument } from './connector-portal-evidence'
import { parseHtml } from './supplier-html'

it('discovers the published native cart display query without admitting writes or private parameters', () => {
  const document = parseHtml(`<body id="cart">
    <script>var prestashop = {
      "customer":{"is_logged":true,"email":"private@example.test"},
      "urls":{"pages":{"cart":"https://supplier.example.com/panier"}},
      "cart":{"products":[]}
    };</script>
    <a href="//supplier.example.com/panier?action=show">Panier</a>
    <a href="/panier?action=add">Ajouter</a>
    <a href="/panier?action=show&amp;token=private-token">Panier privé</a>
    <a href="https://foreign.example.com/panier?action=show">Autre site</a>
  </body>`)
  const observed = describeConnectorPortalDocument(
    document,
    new URL('https://supplier.example.com/panier?action=show')
  )
  expect(observed.evidence).toMatchObject({
    path: '/panier?action=show',
    prestashop: { page: 'cart', cartReadPath: '/panier?action=show' },
    links: [{ path: '/panier?action=show', label: 'Panier' }]
  })
  expect([...observed.prestaBrowsePaths]).toEqual(['/panier?action=show'])
})
