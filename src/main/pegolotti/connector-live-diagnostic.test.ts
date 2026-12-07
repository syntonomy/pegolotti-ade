import assert from 'node:assert/strict'
import { expect, it } from 'vitest'
import { z } from 'zod'
import {
  connectorRecipeDiagnostic,
  withConnectorLiveReadStage
} from './connector-recipe-diagnostic'
import { SupplierPortalContractError } from './supplier-failure-log'
import { SupplierOrderConditionsNotRetrievedError } from './supplier-order-condition-failure'

it('retains the cart condition failure and only static source evidence during a live read', async () => {
  const error = await withConnectorLiveReadStage('cart', async () => {
    throw new SupplierOrderConditionsNotRetrievedError([
      {
        id: 'minimum-cart',
        kind: 'minimum-amount',
        minimumCents: 5000,
        currency: 'EUR',
        taxBasis: null,
        scope: { kind: 'cart' },
        sourceUrl: 'https://supplier.example.com/cart?token=private-token'
      }
    ])
  }).catch((failure: unknown) => failure)
  const diagnostic = connectorRecipeDiagnostic(error, 'portal')
  expect(diagnostic).toMatchObject({
    stage: 'cart',
    code: 'order-conditions-not-retrieved',
    requirements: [
      { id: 'minimum-cart', minimumCents: 5000, sourceUrl: 'https://supplier.example.com/cart' }
    ]
  })
  expect(diagnostic.message).toContain('programs.orderConditions.reads')
  expect(JSON.stringify(diagnostic)).not.toContain('private-token')
})

it('keeps bounded SDK route details and a native failure code without exposing query values or script messages', async () => {
  const cause = Object.assign(
    new SupplierPortalContractError(
      'Le programme fournisseur 0123456789ab n’a pas satisfait son contrat (program-route-rejected).'
    ),
    {
      connectorProgramRoute: {
        role: 'catalogue',
        path: '/customers/private-customer/orders?token=private-token',
        queryKeys: ['token']
      }
    }
  )
  const error = await withConnectorLiveReadStage('catalogue', async () => {
    throw cause
  }).catch((failure: unknown) => failure)
  expect(error).toBe(cause)
  const diagnostic = connectorRecipeDiagnostic(error, 'portal')
  expect(diagnostic).toMatchObject({
    stage: 'catalogue',
    code: 'incompatible-response',
    request: {
      role: 'catalogue',
      route: '/customers/:id/orders',
      queryKeys: ['token'],
      failureCode: 'program-route-rejected'
    }
  })
  expect(diagnostic.message).toContain('program-route-rejected')
  expect(JSON.stringify(diagnostic)).not.toContain('private-customer')
  expect(JSON.stringify(diagnostic)).not.toContain('private-token')
})

it('does not disclose raw native errors, assertions, Zod issues or script-invented failure codes from live reads', () => {
  let assertion: unknown
  try {
    assert.deepEqual({ value: 'private-customer' }, { value: 'other-private-customer' })
  } catch (error) {
    assertion = error
  }
  const causes = [
    new SupplierPortalContractError('private-customer response body'),
    new SupplierPortalContractError(
      'Le programme fournisseur 0123456789ab n’a pas satisfait son contrat (program-private-customer).'
    ),
    assertion,
    z.number().safeParse('private-customer').error
  ]
  for (const cause of causes) {
    const diagnostic = connectorRecipeDiagnostic(cause, 'portal')
    expect(JSON.stringify(diagnostic)).not.toContain('private-customer')
    expect(diagnostic).not.toHaveProperty('actual')
    expect(diagnostic).not.toHaveProperty('expected')
  }
})
