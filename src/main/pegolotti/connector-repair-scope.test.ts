import { expect, it } from 'vitest'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { connectorRepairScopeAllows } from './connector-repair-scope'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The scope check compares plain manifest fields.
const active = {
  version: 1,
  name: 'Grossiste Alpha',
  origin: 'https://grossiste.example.com',
  routes: { account: '/compte', catalogue: '/catalogue' }
} as unknown as PegolottiConnectorManifest
const deliveryTerms = {
  freeDeliveryFrom: { amountCents: 15_000, taxBasis: 'HT' },
  sourceUrl: 'https://grossiste.example.com/livraison'
}

it('limits a delivery-terms catch-up to deliveryTerms', () => {
  const repair = { operation: 'agent' as const, scope: 'delivery-terms' as const }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Same plain manifest fields as the active one.
  const termsOnly = { ...active, deliveryTerms } as unknown as PegolottiConnectorManifest
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Same plain manifest fields as the active one.
  const movedCatalogue = {
    ...active,
    deliveryTerms,
    routes: { account: '/compte', catalogue: '/produits' }
  } as unknown as PegolottiConnectorManifest

  expect(connectorRepairScopeAllows(repair, active, termsOnly)).toBe(true)
  expect(connectorRepairScopeAllows(repair, active, movedCatalogue)).toBe(false)
})
