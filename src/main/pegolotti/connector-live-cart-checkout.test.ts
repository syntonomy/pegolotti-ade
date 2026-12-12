import { beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import { connectorCheckoutQualificationFailure } from './connector-checkout-qualification-gate'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { qualifyConnectorLiveCheckout } from './connector-live-checkout-qualification'
import type { SupplierAdapter } from './supplier-adapter'

type CheckoutState = {
  quantity: number
  taxBasis: 'HT' | 'TTC'
  fulfillment: 'delivery' | 'pickup'
  scope: 'cart' | 'products'
  publishedAmount: boolean
  reviewLink: boolean
  reviewStatus: number
  reviewRedirect: boolean
  reviewLogin: boolean
  minimumCents: number
  qualifiedCart: PegolottiSupplierCart | null
  submittedOrders: string[]
}

const state = vi.hoisted((): CheckoutState => ({
  quantity: 1,
  taxBasis: 'HT',
  fulfillment: 'delivery',
  scope: 'cart',
  publishedAmount: true,
  reviewLink: true,
  reviewStatus: 200,
  reviewRedirect: false,
  reviewLogin: false,
  minimumCents: 30000,
  qualifiedCart: null,
  submittedOrders: []
}))

vi.mock('./supplier-connectors', async () => {
  const { createSupplierCheckout } = await import('./supplier-portal-checkout')
  const { readSupplierOrderConditions } = await import('./supplier-order-condition-reader')
  return {
    createSupplierConnector: (
      _profile: string,
      manifest: Parameters<typeof createSupplierCheckout>[0],
      options: SupplierPortalSessionOptions
    ) => {
      let checkoutPath: string | undefined
      const read = async (): Promise<PegolottiSupplierCart> => {
        const cart: PegolottiSupplierCart = {
          supplierId: 'connector-0123456789abcdef',
          totalCents: state.quantity * 5499,
          totalTaxBasis: state.taxBasis,
          fulfillment: state.fulfillment,
          lines: state.quantity
            ? [
                {
                  id: 'existing',
                  productId: '1:0',
                  name: 'Produit',
                  quantity: state.quantity,
                  ...(state.publishedAmount && { amountCents: state.quantity * 5499 })
                }
              ]
            : []
        }
        const observed = readSupplierOrderConditions(
          state.quantity >= 6 && state.reviewLink ? '<a href="/commande">Commander</a>' : '',
          'https://supplier.example.com/cart',
          cart,
          [
            {
              id: 'minimum',
              kind: 'minimum-amount',
              scope: {
                kind: state.scope,
                ...(state.scope === 'products' && { productIds: ['1:0'] }),
                fulfillment: 'delivery'
              },
              minimumCents: state.minimumCents,
              currency: 'EUR',
              taxBasis: 'HT',
              sourceUrl: 'https://supplier.example.com/cart'
            }
          ]
        )
        checkoutPath = observed.checkoutPath
        return { ...cart, orderConditions: observed.conditions }
      }
      const cart = {
        read,
        change: async (_account: string, change: { kind: string; quantity?: number }) => {
          state.quantity = change.kind === 'remove' ? 0 : change.quantity!
          return read()
        }
      }
      const openCheckout = createSupplierCheckout(
        manifest,
        {
          openCheckout: async (target) => {
            state.qualifiedCart = await read()
            return options.checkoutProbe!(target, async (url) => {
              if (url.pathname !== '/commande') {
                state.submittedOrders.push('unexpected-final-action')
                throw new Error('Final submission is forbidden')
              }
              const response = new Response(
                state.reviewLogin
                  ? '<form><input type="password"></form>'
                  : '<body id="checkout"><h1>Récapitulatif</h1><form action="/place-order" method="post"><button>Valider</button></form></body>',
                { status: state.reviewStatus, headers: { 'content-type': 'text/html' } }
              )
              Object.defineProperty(response, 'url', { value: url.href })
              Object.defineProperty(response, 'redirected', { value: state.reviewRedirect })
              return response
            })
          }
        },
        read,
        () => checkoutPath
      )
      return {
        session: { close() {} },
        adapter: {
          id: 'connector-0123456789abcdef',
          name: 'Fixture',
          description: '',
          cart,
          openCheckout,
          verifyAccount: async () => 'account',
          catalogue: async () => ({
            products: [
              {
                id: '1:0',
                name: 'Produit',
                amountCents: 1,
                taxBasis: 'HT',
                minQuantity: 1,
                quantityStep: 1
              }
            ],
            nextCursor: null
          })
        }
      }
    }
  }
})

function manifest(supported = false) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fixture',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart'
    },
    prestashopCart: true,
    cartVariants: { mode: 'unavailable', reason: 'Pas de remplacement de variante.' },
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Pas de factures.' },
    checkout: supported
      ? { state: 'supported', reviewPath: '/commande' }
      : { state: 'unavailable', reason: 'Minimum actuellement non atteint.' }
  })
}

beforeEach(() => {
  Object.assign(state, {
    quantity: 1,
    taxBasis: 'HT',
    fulfillment: 'delivery',
    scope: 'cart',
    publishedAmount: true,
    reviewLink: true,
    reviewStatus: 200,
    reviewRedirect: false,
    reviewLogin: false,
    minimumCents: 30000,
    qualifiedCart: null,
    submittedOrders: []
  })
})

it('discovers the real review above a monetary minimum and restores the cart instead of accepting unsupported checkout', async () => {
  await expect(probeConnectorLiveCart('fixture', manifest(), () => true)).rejects.toMatchObject({
    diagnostic: { code: 'checkout-route-discovered' },
    proof: {
      restored: true,
      checkout: {
        eligible: true,
        reviewObserved: true,
        reviewVerified: true,
        reviewPath: '/commande',
        finalNotCommitted: true,
        blockingRequirements: []
      }
    }
  })
  expect(state.qualifiedCart).toMatchObject({
    totalCents: 32994,
    totalTaxBasis: 'HT',
    lines: [{ quantity: 6, amountCents: 32994 }]
  })
  expect(state.quantity).toBe(1)
  expect(state.submittedOrders).toEqual([])
})

it('verifies a declared review with observed cart prices and never submits its final form', async () => {
  await expect(
    probeConnectorLiveCart('fixture', manifest(true), () => true)
  ).resolves.toMatchObject({
    restored: true,
    operations: expect.arrayContaining(['minimum-amount', 'restore']),
    checkout: {
      eligible: true,
      reviewObserved: true,
      reviewVerified: true,
      finalNotCommitted: true
    }
  })
  expect(state.quantity).toBe(1)
  expect(state.submittedOrders).toEqual([])
})

it.each(['taxBasis', 'fulfillment', 'scope', 'publishedAmount', 'largeMinimum'] as const)(
  'leaves checkout unqualified when %s does not attest the applicable amount',
  async (field) => {
    if (field === 'taxBasis') {
      state.taxBasis = 'TTC'
    }
    if (field === 'fulfillment') {
      state.fulfillment = 'pickup'
    }
    if (field === 'scope') {
      state.scope = 'products'
    }
    if (field === 'publishedAmount') {
      state.publishedAmount = false
    }
    if (field === 'largeMinimum') {
      state.minimumCents = 99999999
    }
    await expect(probeConnectorLiveCart('fixture', manifest(), () => true)).rejects.toMatchObject({
      diagnostic: { code: 'checkout-qualification-required' },
      proof: { restored: true, checkout: { eligible: false, reviewVerified: false } }
    })
    expect(state.quantity).toBe(1)
    expect(state.submittedOrders).toEqual([])
  }
)

it.each(['http', 'redirect', 'login'] as const)(
  'restores a qualified cart after the review GET fails (%s) and keeps observation distinct from verification',
  async (failure) => {
    if (failure === 'http') {
      state.reviewStatus = 404
    }
    if (failure === 'redirect') {
      state.reviewRedirect = true
    }
    if (failure === 'login') {
      state.reviewLogin = true
    }
    await expect(
      probeConnectorLiveCart('fixture', manifest(true), () => true)
    ).rejects.toMatchObject({
      proof: {
        restored: true,
        checkout: {
          eligible: true,
          reviewObserved: true,
          reviewVerified: false,
          reviewPath: '/commande'
        }
      }
    })
    expect(state.quantity).toBe(1)
    expect(state.submittedOrders).toEqual([])
  }
)

it('retains a genuine unavailable review when an eligible cart exposes no safe review link', async () => {
  state.reviewLink = false
  await expect(probeConnectorLiveCart('fixture', manifest(), () => true)).resolves.toMatchObject({
    restored: true,
    checkout: { eligible: true, reviewObserved: false, reviewVerified: false }
  })
  expect(state.quantity).toBe(1)
  expect(state.submittedOrders).toEqual([])
})

it('ends on an unverified review that still activates when the minimum is out of reach', async () => {
  state.minimumCents = 99999999
  const checkout = { state: 'unverified' as const, reason: 'Minimum hors de portée.' }
  const unverified = { ...manifest(), checkout }
  const proof = await probeConnectorLiveCart('fixture', unverified, () => true)
  expect(proof).toMatchObject({ restored: true, checkout: { eligible: false } })
  const gate = (eligible: boolean, blockingRequirements = proof.checkout!.blockingRequirements) =>
    connectorCheckoutQualificationFailure(
      unverified,
      { ...proof, checkout: { ...proof.checkout!, eligible, blockingRequirements } },
      { mode: 'delivery', request: {} },
      undefined
    )?.report.code
  expect([gate(false), gate(true), gate(false, [])]).toEqual([
    undefined,
    'checkout-qualification-required',
    'checkout-qualification-required'
  ])
})

it('refuses an unverified review when a portal blocker, not a minimum, holds the cart', async () => {
  const cart: PegolottiSupplierCart = {
    supplierId: 'connector-0123456789abcdef',
    lines: [{ id: 'existing', productId: '1:0', name: 'Produit', quantity: 1 }],
    orderConditions: [
      {
        id: 'order-conditions-unverified',
        kind: 'portal-blocker',
        scope: { kind: 'unknown' },
        observedAt: '2026-12-12T00:00:00.000Z',
        sourceUrl: 'https://supplier.example.com/cart',
        blocksCheckout: false,
        message: 'Conditions à vérifier.'
      }
    ]
  }
  const qualify = qualifyConnectorLiveCheckout(
    cart,
    {} as SupplierAdapter,
    'account',
    async () => {},
    () => {},
    () => undefined,
    () => {},
    { state: 'unverified', reason: 'Minimum hors de portée.' }
  )
  await expect(qualify).rejects.toMatchObject({ code: 'checkout-qualification-required' })
})
