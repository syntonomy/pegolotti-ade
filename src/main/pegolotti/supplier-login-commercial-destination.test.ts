import { expect, it } from 'vitest'
import {
  certifyObservedSupplierDestination,
  resolveSupplierCommercialDestination
} from './supplier-login-commercial-destination'

it('selects only the commercial host linked by the supplied public site', async () => {
  const result = await resolveSupplierCommercialDestination({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true,
    readPage: async () => ({
      url: 'https://www.example.com/',
      html: `<nav><a href="https://orders.example.com/shop">Boutique professionnelle</a></nav>
        <template><a href="https://hidden.example.com/shop">Boutique</a></template>
        <a href="http://insecure.example.com/shop">Boutique</a>
        <a href="https://other.example.com/login?state=synthetic">Connexion</a>`
    })
  })
  expect(result.status).toBe('selected')
  expect(result.entryUrl).toBe('https://orders.example.com/shop')
  expect(certifyObservedSupplierDestination(result, result.candidates[0]!.siteRef)?.origin).toBe(
    'https://orders.example.com'
  )
  expect(certifyObservedSupplierDestination(result, 'https://unobserved.example.com')).toBeNull()
})

it('keeps competing observed sites explicit and never authorizes an unobserved suffix sibling', async () => {
  const result = await resolveSupplierCommercialDestination({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true,
    readPage: async () => ({
      url: 'https://www.example.com/',
      html: `<a href="https://orders.example.com/shop">Boutique</a>
        <a href="https://market.example.net/">Marketplace</a>`
    })
  })
  expect(result.status).toBe('ambiguous')
  expect(result.origin).toBe('https://www.example.com')
  const external = result.candidates.find((entry) => entry.origin === 'https://market.example.net')!
  expect(certifyObservedSupplierDestination(result, external.siteRef)?.url).toBe(
    'https://market.example.net/'
  )
  expect(certifyObservedSupplierDestination(result, 'unobserved.example.com')).toBeNull()
})

it('retains the observed stable commercial entry before an ephemeral authentication redirect', async () => {
  const result = await resolveSupplierCommercialDestination({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true,
    readPage: async () => ({
      url: 'https://identity.example.net/authorize?state=synthetic',
      redirects: [
        'https://orders.example.com/shop',
        'https://identity.example.net/authorize?state=synthetic'
      ],
      html: '<form><input type="password"></form>'
    })
  })
  expect(result.entryUrl).toBe('https://orders.example.com/shop')
  expect(result.candidates.map((entry) => entry.url)).toEqual(['https://orders.example.com/shop'])
})

it('does not certify a response host with no observed redirect or a result from a cancelled profile', async () => {
  const abort = new AbortController()
  const result = await resolveSupplierCommercialDestination({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true,
    signal: abort.signal,
    readPage: async () => {
      abort.abort()
      return {
        url: 'https://orders.example.com/',
        html: '<a href="https://market.example.com/shop">Boutique</a>'
      }
    }
  })
  expect(result.candidates).toEqual([])
  expect(result.status).toBe('unavailable')
  const unproven = await resolveSupplierCommercialDestination({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true,
    readPage: async () => ({ url: 'https://orders.example.com/', html: '<input type="password">' })
  })
  expect(unproven.candidates).toEqual([])
})
