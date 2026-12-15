import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorProgramReadUrl } from './connector-program-read-route'

function manifest(overrides: Record<string, unknown>) {
  return pegolottiDeclarativeSupplierManifestSchema.safeParse({
    version: 1,
    name: 'Fournisseur lié',
    origin: 'https://www.fournisseur.fr',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/products',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Aucune facture disponible.' },
    recipe: {
      account: '{}',
      catalogueFirst: '{}',
      catalogueNext: '{}',
      orders: '{}',
      cart: ['{}', '{}', '{}', '{}', '{}']
    },
    ...overrides
  })
}

const linkedRead = {
  catalogue: {
    source: 'return {products:[],nextCursor:null}',
    reads: [{ origin: 'https://shop.fournisseur.fr', path: '/shop/:id' }]
  }
}

it('reads a declared linked shop only through reads that name its origin', () => {
  const parsed = manifest({ linkedOrigins: ['https://shop.fournisseur.fr'], programs: linkedRead })
  expect(parsed.success).toBe(true)
  const definition = parsed.data!
  expect(
    connectorProgramReadUrl(definition, 'catalogue', 'https://shop.fournisseur.fr/shop/riz')?.href
  ).toBe('https://shop.fournisseur.fr/shop/riz')
  expect(connectorProgramReadUrl(definition, 'catalogue', '/shop/riz')).toBeNull()
  expect(
    connectorProgramReadUrl(definition, 'catalogue', 'https://shop.fournisseur.fr/products')
  ).toBeNull()
  expect(
    connectorProgramReadUrl(definition, 'catalogue', 'https://livraison.fournisseur.fr/shop/riz')
  ).toBeNull()
})

it('refuses linked shops on another site and reads of undeclared origins', () => {
  expect(manifest({ programs: linkedRead }).success).toBe(false)
  const otherSite = {
    catalogue: {
      ...linkedRead.catalogue,
      reads: [{ origin: 'https://shop.autre.fr', path: '/shop' }]
    }
  }
  expect(manifest({ linkedOrigins: ['https://shop.autre.fr'], programs: otherSite }).success).toBe(
    false
  )
  expect(manifest({ linkedOrigins: ['https://www.fournisseur.fr'] }).success).toBe(false)
})

it('serves a routed cart only from its linked shop and refuses service hosts as shops', () => {
  const shop = 'https://shop.fournisseur.fr'
  const cart = { source: 'return {lines:[]}' }
  const parsed = manifest({
    linkedOrigins: [shop],
    routeOrigins: { cart: shop },
    programs: { cart }
  })
  expect(parsed.success).toBe(true)
  const definition = parsed.data!
  expect(connectorProgramReadUrl(definition, 'cart', `${shop}/cart`)?.href).toBe(`${shop}/cart`)
  expect(connectorProgramReadUrl(definition, 'cart', '/cart')).toBeNull()
  expect(manifest({ linkedOrigins: [shop], routeOrigins: { cart: shop } }).success).toBe(false)
  expect(manifest({ linkedOrigins: ['https://cdn-eu.fournisseur.fr'] }).success).toBe(false)
})
