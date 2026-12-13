import { expect, it } from 'vitest'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierCheckoutTarget } from './supplier-checkout-browser'
import { createSupplierCheckout } from './supplier-portal-checkout'

it('keeps the portal cart available below its minimum and continues checkout once it is met', async () => {
  const manifest: PegolottiDeclarativeSupplierManifest = {
    version: 1,
    name: 'Fournisseur de recette',
    origin: 'https://supplier.example.com',
    loginPath: '/compte',
    orderSource: 'invoice',
    routes: {
      account: '/compte',
      catalogue: '/produits',
      cart: '/panier',
      cartMutation: '/panier'
    },
    prestashopCart: true,
    checkout: { state: 'unavailable', reason: 'Le panier initial ne permet pas de confirmer.' }
  }
  let quantity = 20
  const targets: SupplierCheckoutTarget[] = []
  const transport = {
    openCheckout: async (target: SupplierCheckoutTarget): Promise<'cart'> => {
      targets.push(target)
      return 'cart'
    }
  }
  const readCart = async (): Promise<PegolottiSupplierCart> => ({
    supplierId: 'connector-0123456789abcdef',
    lines: [{ id: 'rice', productId: 'rice', name: 'Riz', quantity }],
    orderConditions: [
      {
        id: 'minimum',
        kind: 'minimum-quantity',
        minimum: 50,
        current: quantity,
        unit: 'articles',
        scope: { kind: 'cart' },
        observedAt: '2026-12-07T10:00:00.000Z',
        sourceUrl: 'https://supplier.example.com/panier',
        blocksCheckout: quantity < 50
      }
    ]
  })
  const open = createSupplierCheckout(manifest, transport, readCart, () => '/commande')
  await open!('account', () => undefined)
  quantity = 50
  await open!('account', () => undefined)
  const explicitCartPath = createSupplierCheckout(
    { ...manifest, checkout: { state: 'supported', reviewPath: '/commande', cartPath: '/panier' } },
    transport,
    readCart,
    () => undefined
  )
  quantity = 20
  await explicitCartPath!('account', () => undefined)
  quantity = 50
  await explicitCartPath!('account', () => undefined)
  const separateCartPage = createSupplierCheckout(
    {
      ...manifest,
      checkout: { state: 'supported', reviewPath: '/commande', cartPath: '/panier-client' }
    },
    transport,
    readCart,
    () => undefined
  )
  await separateCartPage!('account', () => undefined)
  expect(targets).toEqual([
    { cartUrl: 'https://supplier.example.com/panier?action=show' },
    {
      cartUrl: 'https://supplier.example.com/panier?action=show',
      reviewUrl: 'https://supplier.example.com/commande'
    },
    { cartUrl: 'https://supplier.example.com/panier?action=show' },
    {
      cartUrl: 'https://supplier.example.com/panier?action=show',
      reviewUrl: 'https://supplier.example.com/commande'
    },
    {
      cartUrl: 'https://supplier.example.com/panier-client',
      reviewUrl: 'https://supplier.example.com/commande'
    }
  ])
})
