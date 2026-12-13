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

it('reports the pending capability on deadline with only its last known request and elapsed phase time', async () => {
  const { vi } = await import('vitest')
  const { createConnectorLiveReadProgress } = await import('./connector-recipe-diagnostic')
  const { withConnectorLiveReadDeadline } = await import('./connector-live-capability-read')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  try {
    const progress = createConnectorLiveReadProgress('https://supplier.example.com')
    const failure = withConnectorLiveReadDeadline(
      Date.now() + 1000,
      () =>
        progress.read('orders', async () => {
          progress.request('/index.php?controller=order-detail&id_order=private-reference', 'http')
          return new Promise<never>(() => {})
        }),
      progress.failure
    ).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1000)
    const error = await failure
    expect(error).toBeInstanceOf(SupplierPortalContractError)
    const diagnostic = connectorRecipeDiagnostic(error, 'portal')
    expect(diagnostic).toMatchObject({
      stage: 'orders',
      elapsedMs: 1000,
      substep: 'http-read',
      lastRequest: { route: '/index.php', queryKeys: ['controller', 'id_order'] }
    })
    expect(diagnostic).not.toHaveProperty('request')
    expect(JSON.stringify(diagnostic)).not.toContain('private-reference')
  } finally {
    vi.useRealTimers()
  }
})
