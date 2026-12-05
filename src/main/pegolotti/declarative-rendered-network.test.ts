import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'

it('projects rendered account and catalogue samples without claiming complete pagination', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur rendu fictif',
    origin: 'https://rendered.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/shop',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Factures importées par le restaurant.' },
    renderedNetwork: {
      account: { pagePath: '/account', responsePath: '/buyer-data' },
      catalogue: { pagePath: '/shop', responsePath: '/listing-data' }
    },
    responses: {
      account: { kind: 'record', fields: { id: { kind: 'get', path: ['buyer', 'key'] } } },
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            path: ['rows'],
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'get', path: ['sku'] },
                name: { kind: 'get', path: ['label'] },
                amountCents: { kind: 'get', path: ['price'], convert: 'euro-cents' }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: {
      account: { buyer: { key: 'fictitious-buyer' }, secret: 'UNPROJECTED-FICTITIOUS' },
      catalogueFirst: { rows: [{ sku: 'carrots', label: 'Carottes', price: '12,40' }] },
      catalogueNext: { rows: [] },
      cart: [{ lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }]
    }
  })
  const fixture = connectorRecipeFixture(manifest)
  const adapter = createDeclarativeSupplierAdapter(
    'connector-1234567890abcdef',
    manifest,
    fixture.transport
  )
  const account = await adapter.verifyAccount!()
  const page = await adapter.catalogue!(account, null)
  expect(page).toMatchObject({
    products: [{ id: 'carrots', name: 'Carottes', amountCents: 1240 }],
    nextCursor: null,
    incomplete: true,
    partialReason: 'portal-limit'
  })
  await expect(adapter.catalogue!(account, 'unverified-page')).rejects.toThrow()
  await expect(adapter.catalogue!('different-account', null)).rejects.toThrow()
})
