import { expect, it } from 'vitest'
import { createSupplierObservationRequestGuard } from './supplier-portal-observation-requests'

type Request = Parameters<ReturnType<typeof createSupplierObservationRequestGuard>>[0]

function decide(request: Partial<Request> & Pick<Request, 'url'>, body?: string) {
  const blocked: string[] = []
  const allowed = createSupplierObservationRequestGuard({
    onBlocked: ({ reason }) => blocked.push(reason)
  })({
    method: 'GET',
    resourceType: 'xhr',
    ...request,
    ...(body !== undefined && { uploadData: [{ bytes: Buffer.from(body) }] })
  })
  return allowed ? 'allowed' : blocked[0]
}

it('lets the observed page fetch its data and cancels only what submits an order or leaves the account', () => {
  expect(
    decide(
      { url: 'https://api.shop.example/graphql', method: 'POST' },
      '{"query":"query Search{products{paymentTerms}}"}'
    )
  ).toBe('allowed')
  expect(decide({ url: 'https://api.shop.example/graphql', method: 'OPTIONS' })).toBe('allowed')
  expect(decide({ url: 'https://cdn.other.example/app.js', resourceType: 'script' })).toBe(
    'allowed'
  )
  expect(
    decide({ url: 'https://id.shop.example/oauth/token', method: 'POST' }, 'grant_type=refresh')
  ).toBe('allowed')
  expect(
    decide({ url: 'https://api.shop.example/api/checkout/place-order', method: 'POST' }, '{}')
  ).toBe('order-submission')
  expect(
    decide({ url: 'https://api.shop.example/rpc', method: 'POST' }, '{"action":"placeOrder"}')
  ).toBe('order-submission')
  expect(
    decide(
      { url: 'https://api.shop.example/graphql', method: 'POST' },
      '{"query":"mutation{completeCheckout{id}}"}'
    )
  ).toBe('order-submission')
  expect(
    decide(
      { url: 'https://api.shop.example/api/checkout/cart', method: 'POST' },
      '{"operationName":"CheckoutSettings","filter":{"paymentStatus":"open"}}'
    )
  ).toBe('allowed')
  expect(
    decide({ url: 'https://api.shop.example/purchase-orders/search', method: 'POST' }, '{}')
  ).toBe('allowed')
  expect(
    decide(
      { url: 'https://api.shop.example/graphql', method: 'POST' },
      '{"operationName":"CheckoutComplete"}'
    )
  ).toBe('order-submission')
  expect(decide({ url: 'https://api.shop.example/api/checkout', method: 'POST' }, '{}')).toBe(
    'order-submission'
  )
  expect(decide({ url: 'wss://live.shop.example/hub', resourceType: 'webSocket' })).toBe('allowed')
  expect(decide({ url: 'https://www.shop.example/logout' })).toBe('sign-out')
  expect(decide({ url: 'https://www.shop.example/cart/checkout', resourceType: 'mainFrame' })).toBe(
    'side-effect-path'
  )
})
