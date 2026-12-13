import { expect, it } from 'vitest'
import { pegolottiOdooSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { PegolottiSupplierOrderRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import {
  connectorObservedCapabilityIssues,
  type ConnectorCapabilityEvidence
} from './connector-observed-capabilities'

it('requires a minimum discovered by the real cart read even without prior page evidence and on Odoo V2', () => {
  const manifest = pegolottiOdooSupplierManifestSchema.parse({
    version: 2,
    protocol: 'odoo-website-sale',
    name: 'Fournisseur de recette',
    origin: 'https://supplier.example.com',
    orderSource: 'invoice',
    invoiceIssuer: 'Fournisseur de recette',
    routes: {
      account: '/my/home',
      login: '/web/login',
      catalogue: '/shop',
      invoices: '/my/invoices',
      cart: '/shop/cart',
      cartAdd: '/shop/cart/add',
      cartUpdate: '/shop/cart/update',
      variant: '/website_sale/get_combination_info'
    }
  })
  const requirement = {
    id: 'minimum-50',
    kind: 'minimum-quantity',
    minimum: 50,
    unit: 'articles',
    scope: { kind: 'category', category: 'Accueil', fulfillment: 'delivery' },
    sourceUrl: 'https://supplier.example.com/shop/cart'
  } satisfies PegolottiSupplierOrderRequirement
  const live: PegolottiConnectorLiveReadProof = {
    accountKey: 'fixture',
    cartRead: true,
    orderRequirements: [requirement]
  }
  expect(connectorObservedCapabilityIssues(manifest, [], live)).toMatchObject([
    { path: ['orderRequirements'], code: 'observed-capability-omitted' }
  ])
  expect(
    connectorObservedCapabilityIssues({ ...manifest, orderRequirements: [requirement] }, [], live)
  ).toEqual([])
  expect(
    connectorObservedCapabilityIssues(
      { ...manifest, orderRequirements: [{ ...requirement, minimum: 40 }] },
      [],
      live
    )
  ).toMatchObject([{ path: ['orderRequirements'], code: 'observed-capability-omitted' }])
  const global = {
    ...requirement,
    id: 'minimum-cart-50',
    scope: { kind: 'cart' },
    sourceUrl: 'https://supplier.example.com/terms'
  } satisfies PegolottiSupplierOrderRequirement
  const discovery = [
    {
      capability: 'orderRequirements',
      state: 'verified',
      source: '/shop/cart',
      requirements: [requirement]
    }
  ] satisfies ConnectorCapabilityEvidence[]
  const globalRead = { ...live, orderRequirements: [global] }
  expect(
    connectorObservedCapabilityIssues(
      { ...manifest, orderRequirements: [global] },
      discovery,
      globalRead
    )
  ).toMatchObject([{ path: ['orderRequirements'], code: 'observed-capability-omitted' }])
  expect(
    connectorObservedCapabilityIssues(
      { ...manifest, orderRequirements: [requirement] },
      discovery,
      globalRead
    )
  ).toMatchObject([{ path: ['orderRequirements'], code: 'observed-capability-omitted' }])
  expect(
    connectorObservedCapabilityIssues(
      { ...manifest, orderRequirements: [requirement, global] },
      discovery,
      globalRead
    )
  ).toEqual([])
})
