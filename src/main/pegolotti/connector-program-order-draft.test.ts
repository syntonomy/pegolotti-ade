import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { runSupplierConnectorProgram } from './connector-program'

function manifest(path: string, body: unknown) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur avec brouillons',
    origin: 'https://supplier.example.com',
    loginPath: '/connexion',
    routes: {
      account: '/compte',
      catalogue: '/catalogue',
      orders: '/historique',
      cart: '/Home/PasserCommande',
      cartMutation: path.split('?')[0]
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Pas de PDF publié.' },
    cartVariants: { mode: 'unavailable', reason: 'Pas de variante.' },
    programs: {
      cartChange: {
        source: `return JSON.parse(broker.write({path:${JSON.stringify(path)},encoding:'form',body:${JSON.stringify(body)}}).body);`
      }
    },
    recipe: {
      account: '{}',
      catalogueFirst: '{}',
      catalogueNext: '{}',
      orders: '{}',
      cart: ['initial', 'added', 'changed', 'removed'],
      writes: [
        { path, encoding: 'form', body: 'quantity=1' },
        { path, encoding: 'form', body: 'quantity=5' },
        { path, encoding: 'form', body: 'quantity=0' }
      ]
    }
  })
}

async function write(path: string, body: unknown) {
  return runSupplierConnectorProgram(
    manifest(path, body),
    'cartChange',
    {},
    {
      read: async () => Response.json({}),
      postCart: async (_url, form) => Response.json({ savedQuantity: form.get('quantity') })
    },
    async () => {}
  )
}

it('executes a declared editable-order mutation without requiring a cart-named URL', async () => {
  await expect(
    write('/Home/addArticleToCommande', { article: '20', quantity: '5' })
  ).resolves.toEqual({ savedQuantity: '5' })
})

it('rejects a final French order-validation field instead of sending it', async () => {
  await expect(write('/cart', { quantity: '5', validerCmdBtn: '' })).rejects.toThrow()
})

it('rejects an undeclared mutation query instead of sending it', async () => {
  await expect(write('/cart?action=validate', { quantity: '5' })).rejects.toThrow(
    'program-write-rejected'
  )
})

it('rejects a final French order-validation route instead of sending it', async () => {
  await expect(write('/cart/ValiderCommande', { quantity: '5' })).rejects.toThrow()
})
