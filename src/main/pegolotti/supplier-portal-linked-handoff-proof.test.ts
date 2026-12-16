import { expect, it } from 'vitest'
import {
  createSupplierLinkedJourney,
  supplierLinkedProof,
  type SupplierLinkedPage
} from './supplier-portal-linked-handoff-proof'

const target = new URL('https://docs.example.fr/factures')
const flags = { challenge: false, signOut: false, signOutHosts: [], signInHosts: [], content: true }
const page = (
  location: string,
  overrides: Partial<SupplierLinkedPage> = {}
): SupplierLinkedPage => ({
  location: new URL(location),
  target,
  status: 200,
  journey: 'returned',
  flags,
  identityHosts: ['idam.example.fr'],
  hopped: true,
  settled: true,
  ...overrides
})

it('accepts only a settled shop page that shows the account behind its identity provider', () => {
  expect(supplierLinkedProof(page('https://docs.example.fr/factures/liste'))).toBe(
    'identity-return'
  )
  expect(
    supplierLinkedProof(
      page('https://docs.example.fr/', { flags: { ...flags, signInHosts: ['idam.example.fr'] } })
    )
  ).toBeNull()
  expect(supplierLinkedProof(page('https://docs.example.fr/factures#error=login_required'))).toBe(
    null
  )
  const direct = { journey: 'direct', hopped: false } as const
  expect(supplierLinkedProof(page('https://docs.example.fr/factures', direct))).toBe('shop-session')
  expect(
    supplierLinkedProof(page('https://docs.example.fr/factures', { ...direct, settled: false }))
  ).toBeNull()
})

it('counts an identity provider that answers only with redirects as a return to the shop', () => {
  const journey = createSupplierLinkedJourney(target, (url) => url.hostname === 'idam.example.fr')
  journey.redirect('https://idam.example.fr/authorize?client_id=docs')
  journey.redirect('https://docs.example.fr/callback?code=abc')
  journey.redirect('https://docs.example.fr/factures')
  journey.commit('https://docs.example.fr/factures', 200)
  expect(journey.journey()).toBe('returned')
})
