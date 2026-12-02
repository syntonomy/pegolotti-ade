import { expect, it, vi } from 'vitest'
import { createSupplierPreviewRequestGuard } from './supplier-portal-preview-requests'

vi.mock('electron', () => ({}))

it('reuses a portal session once through its exact bounded XHR and rejects cart traffic', () => {
  const storefront = 'https://shop.metro.fr/shop/category/frais/boucherie'
  const auth = 'https://shop.metro.fr/ordercapture/login/auth/loginWithIdamAccessToken?country=FR'
  let document = 'about:blank'
  const allow = createSupplierPreviewRequestGuard({
    storefront,
    activeDocument: () => document,
    allowResource: () => false,
    sessionReuseUrl: auth
  })
  const request = (
    url: string,
    method: string,
    resourceType: Electron.OnBeforeRequestListenerDetails['resourceType'],
    bytes?: Buffer
  ) =>
    allow({
      url,
      method,
      resourceType,
      uploadData: bytes ? [{ bytes }] : undefined
    } as Electron.OnBeforeRequestListenerDetails)

  expect(request('about:blank', 'GET', 'mainFrame')).toBe(true)
  expect(request(auth, 'POST', 'xhr', Buffer.from('session'))).toBe(false)
  document = storefront
  expect(request(auth, 'POST', 'mainFrame', Buffer.from('session'))).toBe(false)
  expect(request(auth, 'POST', 'xhr')).toBe(false)
  expect(request(auth, 'POST', 'xhr', Buffer.alloc(16_385))).toBe(false)
  expect(request(`${auth}&customerId=other`, 'POST', 'xhr', Buffer.from('session'))).toBe(false)
  expect(
    request(auth.replace('shop.metro.fr', 'example.com'), 'POST', 'xhr', Buffer.from('session'))
  ).toBe(false)
  expect(
    request('https://shop.metro.fr/ordercapture/customercart/carts/alias/current', 'GET', 'xhr')
  ).toBe(false)
  expect(
    request(
      'https://shop.metro.fr/ordercapture/customercart/carts/123/items',
      'POST',
      'xhr',
      Buffer.from('cart')
    )
  ).toBe(false)
  expect(request(auth, 'POST', 'xhr', Buffer.from('session'))).toBe(true)
  expect(request(auth, 'POST', 'xhr', Buffer.from('session'))).toBe(false)
})
