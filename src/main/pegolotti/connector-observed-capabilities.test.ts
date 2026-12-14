import { expect, it } from 'vitest'
import { pegolottiOdooSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { PegolottiSupplierOrderRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import {
  connectorObservedCapabilityIssues,
  type ConnectorCapabilityEvidence
} from './connector-observed-capabilities'
import { observeConnectorDeliveryTerms } from './connector-delivery-terms-evidence'

const odoo = () =>
  pegolottiOdooSupplierManifestSchema.parse({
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

it('narrows an unknown-scope minimum only with a quote of the observed sentence', () => {
  const observed = {
    id: 'minimum-cgv',
    kind: 'minimum-quantity',
    minimum: 50,
    unit: 'produits',
    scope: { kind: 'unknown' },
    sourceUrl: 'https://supplier.example.com/content/3-cgv'
  } satisfies PegolottiSupplierOrderRequirement
  const evidence = [
    {
      capability: 'orderRequirements',
      state: 'verified',
      source: '/content/3-cgv',
      requirements: [observed],
      messages: {
        'minimum-cgv': 'Nous imposons un minimum de 50 produits par commande, par lot de 5.'
      }
    }
  ] satisfies ConnectorCapabilityEvidence[]
  const narrowed = (quote: string) =>
    connectorObservedCapabilityIssues(
      {
        ...odoo(),
        orderRequirements: [
          { ...observed, scope: { kind: 'cart' }, refinement: { from: 'unknown-scope', quote } }
        ]
      },
      evidence
    )
  expect(narrowed('un minimum de 50 produits par commande')).toEqual([])
  expect(narrowed('un minimum de 50 produits pour ce produit')).toMatchObject([
    { path: ['orderRequirements', 'minimum-cgv'], code: 'observed-requirement-scope-unconfirmed' }
  ])
})

it('keeps an observed checkout declared unverified until a probe reaches the review', () => {
  const evidence = [
    { capability: 'checkout', state: 'verified', source: '/commande' }
  ] satisfies ConnectorCapabilityEvidence[]
  const issues = (checkout: ReturnType<typeof odoo>['checkout'], eligible?: boolean) =>
    connectorObservedCapabilityIssues(
      { ...odoo(), checkout },
      evidence,
      eligible === undefined
        ? undefined
        : {
            accountKey: 'fixture',
            checkout: {
              eligible,
              reviewObserved: false,
              reviewVerified: false,
              finalNotCommitted: true,
              blockingRequirements: eligible ? [] : ['minimum-cgv']
            }
          }
    )
  const unverified = {
    state: 'unverified',
    reason: 'Minimum de 50 produits hors de portée.'
  } as const
  expect(issues(unverified)).toEqual([])
  expect(issues(unverified, false)).toEqual([])
  expect(issues(unverified, true)).toMatchObject([{ path: ['checkout'] }])
  expect(issues({ state: 'unavailable', reason: 'Aucune revue.' } as const)).toMatchObject([
    { path: ['checkout'], code: 'observed-capability-omitted' }
  ])
})

it('requires published delivery terms or a sourced review once a page publishes them', () => {
  const page = observeConnectorDeliveryTerms(
    'Nos desserts. Livraison du lundi au samedi pour toute commande passée avant 22H00. Livraison offerte à partir de 300 € HT.',
    '/content/68-livraison'
  )
  expect(
    observeConnectorDeliveryTerms('Nos desserts sont faits maison.', '/').capabilities
  ).toEqual([])
  expect(connectorObservedCapabilityIssues(odoo(), page.capabilities)).toMatchObject([
    { path: ['deliveryTerms'], code: 'observed-capability-omitted' }
  ])
  expect(
    connectorObservedCapabilityIssues(
      {
        ...odoo(),
        deliveryTerms: {
          sourceUrl: 'https://supplier.example.com/content/68-livraison',
          zones: [
            {
              zone: 'Île-de-France',
              sourceUrl: 'https://supplier.example.com/content/68-livraison',
              deliveryWeekdays: ['monday', 'saturday'],
              freeDeliveryFrom: { amountCents: 30000, taxBasis: 'HT' }
            }
          ]
        }
      },
      page.capabilities
    )
  ).toEqual([])
})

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
