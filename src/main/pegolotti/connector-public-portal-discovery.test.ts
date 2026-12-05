import { beforeEach, expect, it, vi } from 'vitest'
import type * as OAuthAddresses from '../bots/tool-oauth/oauth-endpoint-address'
import {
  discoverPublicSupplierPortal,
  probePublicSupplierDestination,
  readPublicSupplierPortalPage
} from './connector-public-portal-discovery'

const { network } = vi.hoisted(
  (): {
    network: {
      replies: Map<string, Response>
      destinations: string[]
      credentialModes: (RequestCredentials | undefined)[]
      privateHost: string
    }
  } => ({
    network: {
      replies: new Map<string, Response>(),
      destinations: [],
      credentialModes: [],
      privateHost: ''
    }
  })
)

vi.mock('../network/http-client', () => ({
  getMainHttpClient: () => ({
    fetch: async (url: string, init?: RequestInit) => {
      network.destinations.push(url)
      network.credentialModes.push(init?.credentials)
      return network.replies.get(url) ?? new Response('', { status: 404 })
    }
  })
}))
vi.mock('../bots/tool-oauth/oauth-endpoint-address', async (original) => ({
  ...(await original<typeof OAuthAddresses>()),
  systemAddressLookup: async (host: string) =>
    host === network.privateHost ? ['127.0.0.1'] : ['8.8.8.8']
}))

beforeEach(() => {
  network.replies.clear()
  network.destinations = []
  network.credentialModes = []
  network.privateHost = ''
})

it('keeps login resolution within its approved origin before following a redirect', async () => {
  network.replies.set(
    'https://orders.example.com/shop',
    new Response('', {
      status: 302,
      headers: {
        location: 'https://identity.example.net/authorize?state=synthetic',
        'set-cookie': 'FICTITIOUS-PREFLIGHT=rotated; Secure'
      }
    })
  )
  let rejected: string | undefined
  await expect(
    readPublicSupplierPortalPage('https://orders.example.com/shop', {
      isCurrent: () => true,
      allowDestination: (address) => {
        if (new URL(address).origin === 'https://orders.example.com') {
          return true
        }
        rejected = address
        return false
      }
    })
  ).rejects.toMatchObject({ reason: 'read-unavailable' })
  expect(rejected).toBe('https://identity.example.net/authorize?state=synthetic')
  expect(network.destinations).toEqual(['https://orders.example.com/shop'])
})

it('discovers the commercial redirect without replaying transient authentication or browser credentials', async () => {
  network.replies.set(
    'https://www.example.com/',
    new Response('', {
      status: 302,
      headers: { location: 'https://orders.example.com/shop' }
    })
  )
  network.replies.set(
    'https://orders.example.com/shop',
    new Response('', {
      status: 302,
      headers: { location: 'https://identity.example.net/authorize?state=synthetic' }
    })
  )
  const result = await discoverPublicSupplierPortal({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true
  })
  expect(result.entryUrl).toBe('https://orders.example.com/shop')
  expect(network.destinations).toEqual([
    'https://www.example.com/',
    'https://orders.example.com/shop'
  ])
  expect(network.credentialModes.every((mode) => mode === 'omit')).toBe(true)
})

it('refuses private redirects and reports a public server refusal without inventing a candidate', async () => {
  network.privateHost = 'private.example.com'
  network.replies.set(
    'https://www.example.com/',
    new Response('', {
      status: 302,
      headers: { location: 'https://private.example.com/shop' }
    })
  )
  const privateResult = await discoverPublicSupplierPortal({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true
  })
  expect(privateResult.status).toBe('unavailable')
  expect(privateResult.candidates).toEqual([])
  expect(network.destinations).toEqual(['https://www.example.com/'])
  network.replies.set(
    'https://www.example.com/',
    new Response('', {
      status: 403,
      headers: { 'content-type': 'text/html' }
    })
  )
  const refused = await discoverPublicSupplierPortal({
    initialUrl: 'https://www.example.com/',
    isCurrent: () => true
  })
  expect(refused.reason).toBe('public-http-refused')
  expect(refused.httpStatus).toBe(403)
  expect(refused.candidates).toEqual([])
})

it('certifies a proposed same-site page as a public read without inventing a link from a refused seed', async () => {
  network.replies.set('https://www.example.com/', new Response('', { status: 403 }))
  network.replies.set(
    'https://orders.example.com/shop',
    new Response('<title>Espace professionnel</title><a href="/account/login">Me connecter</a>', {
      headers: { 'content-type': 'text/html' }
    })
  )
  const result = await probePublicSupplierDestination({
    seedUrl: 'https://www.example.com/',
    targetUrl: 'https://orders.example.com/shop',
    isCurrent: () => true
  })
  expect(result.entryUrl).toBe('https://orders.example.com/shop')
  const exact = result.candidates.find((entry) => entry.url === 'https://orders.example.com/shop')
  expect(exact?.proof).toBe('public-page')
  expect(exact?.sourceUrl).toBe('https://www.example.com/')
  expect(exact?.label).toBe('Espace professionnel')
  expect(
    result.candidates.find((entry) => entry.url === 'https://orders.example.com/account/login')
      ?.proof
  ).toBe('link')
  expect(network.destinations).toEqual(['https://orders.example.com/shop'])
  expect(network.credentialModes).toEqual(['omit'])
})

it('does not certify private, cross-site, failed, or transient destinations proposed by an agent', async () => {
  const probe = (targetUrl: string) =>
    probePublicSupplierDestination({
      seedUrl: 'https://www.example.com/',
      targetUrl,
      isCurrent: () => true
    })
  expect((await probe('https://orders.example.net/shop')).candidates).toEqual([])
  network.privateHost = 'private.example.com'
  expect((await probe('https://private.example.com/shop')).candidates).toEqual([])
  expect(network.destinations).toEqual([])
  network.replies.set(
    'https://orders.example.com/shop',
    new Response('', {
      status: 403,
      headers: { 'content-type': 'text/html' }
    })
  )
  const failed = await probe('https://orders.example.com/shop')
  expect(failed.reason).toBe('public-http-refused')
  expect(failed.candidates).toEqual([])
  network.replies.set(
    'https://orders.example.com/shop',
    new Response('', {
      status: 302,
      headers: { location: 'https://identity.example.com/authorize?state=synthetic' }
    })
  )
  expect((await probe('https://orders.example.com/shop')).candidates).toEqual([])
  expect((await probe('https://orders.example.com/shop?token=synthetic')).candidates).toEqual([])
})

it('reports a real canonical redirect without certifying the proposed alias or an identity landing page', async () => {
  network.replies.set(
    'https://orders.example.com/',
    new Response('', {
      status: 302,
      headers: { location: 'https://orders.example.com/shop' }
    })
  )
  network.replies.set(
    'https://orders.example.com/shop',
    new Response('<title>Boutique</title>', {
      headers: { 'content-type': 'text/html' }
    })
  )
  const result = await probePublicSupplierDestination({
    seedUrl: 'https://www.example.com/',
    targetUrl: 'https://orders.example.com/',
    isCurrent: () => true
  })
  expect(result.status).toBe('unavailable')
  expect(result.candidates).toEqual([])
  expect(result.observedDestination).toEqual({
    url: 'https://orders.example.com/shop',
    origin: 'https://orders.example.com',
    proof: 'redirect'
  })
  network.replies.set(
    'https://orders.example.com/',
    new Response('', {
      status: 302,
      headers: { location: 'https://identity.example.com/web/signin' }
    })
  )
  network.replies.set(
    'https://identity.example.com/web/signin',
    new Response('<title>Connexion</title>', {
      headers: { 'content-type': 'text/html' }
    })
  )
  const identity = await probePublicSupplierDestination({
    seedUrl: 'https://www.example.com/',
    targetUrl: 'https://orders.example.com/',
    isCurrent: () => true
  })
  expect(identity.observedDestination).toBeUndefined()
  expect(identity.candidates).toEqual([])
})
