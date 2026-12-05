import { expect, it } from 'vitest'
import {
  supplierObservationAddress,
  supplierObservationHtml,
  supplierObservationJson,
  supplierObservationResourceUrl
} from './supplier-portal-observation-data'

it('keeps an observed GET transport address private while exposing only its route and query names', () => {
  const address = supplierObservationResourceUrl(
    'https://supplier.example.net/catalogue?region=fr&buyer=FICTITIOUS-BUYER&__t=123&token=FICTITIOUS-TOKEN&state=FICTITIOUS-STATE'
  )
  expect(address?.searchParams.get('buyer')).toBe('FICTITIOUS-BUYER')
  expect(supplierObservationAddress(address!)).toEqual({
    url: 'https://supplier.example.net/catalogue',
    queryKeys: ['region', 'buyer', '__t']
  })
  expect(
    supplierObservationResourceUrl('https://supplier.example.net/api?action=delete')
  ).toBeNull()
  expect(supplierObservationResourceUrl('https://supplier.example.net/oauth/token')).toBeNull()
  expect(
    supplierObservationResourceUrl('https://user:password@supplier.example.net/catalogue')
  ).toBeNull()
})

it('preserves catalogue facts without forwarding nested credentials or OAuth query values', () => {
  const result = supplierObservationJson({
    products: [{ name: 'Carottes', price: 12.4, productCode: 'CAR-10' }],
    accessToken: 'FICTITIOUS-ACCESS',
    apiKey: 'FICTITIOUS-API-KEY',
    auth: 'FICTITIOUS-AUTH',
    account: { password: 'FICTITIOUS-PASSWORD', email: 'fiction@example.invalid' },
    headers: { Authorization: 'FICTITIOUS-AUTHORIZATION' },
    continuation: '/callback?code=FICTITIOUS-CODE&state=FICTITIOUS-STATE'
  })
  expect(result).toMatchObject({
    products: [{ name: 'Carottes', price: 12.4, productCode: 'CAR-10' }]
  })
  const output = JSON.stringify(result)
  for (const secret of [
    'FICTITIOUS-ACCESS',
    'FICTITIOUS-API-KEY',
    'FICTITIOUS-AUTH',
    'FICTITIOUS-PASSWORD',
    'FICTITIOUS-AUTHORIZATION',
    'FICTITIOUS-CODE',
    'FICTITIOUS-STATE',
    'fiction@example.invalid'
  ]) {
    expect(output).not.toContain(secret)
  }
  const html = supplierObservationHtml(
    '<main><h1>Carottes 12,40 €</h1><input value="FICTITIOUS-PASSWORD"><script>const token="FICTITIOUS-ACCESS"</script></main>'
  )
  expect(html.text).toContain('Carottes 12,40 €')
  expect(JSON.stringify(html)).not.toContain('FICTITIOUS-')
})
