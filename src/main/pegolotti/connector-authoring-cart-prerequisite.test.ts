import { expect, it, vi } from 'vitest'
import { runConnectorAuthoringValidation } from './connector-authoring-validation'

vi.mock('./supplier-connectors', () => ({
  verifySupplierConnectorLiveRead: async () => {
    throw new Error('The private portal is unavailable in this fixture.')
  }
}))
vi.mock('./connector-portal-onboarding', () => ({ getConnectorPortalDiscovery: () => undefined }))

it('requests the missing real-cart prerequisite before an unavailable portal and still reads that portal when the probe is requested', async () => {
  const manifest = {
    version: 1,
    name: 'Fixture supplier',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    invoiceImport: { mode: 'manual', reason: 'No invoice area in this fixture.' },
    orderSource: 'portal'
  }
  const input = {
    blob: JSON.stringify(manifest),
    profileId: 'fixture-profile',
    request: {
      runId: 'fixture-run',
      taskId: 'task_111111111111',
      status: 'dispatched' as const,
      name: 'Fixture supplier',
      origin: 'https://supplier.example.com',
      seedOrigin: 'https://supplier.example.com',
      portal: 'https://supplier.example.com/',
      requiresPortalPreview: false
    },
    store: { activeDelivery: async () => null },
    scopeKey: 'fixture-cart-prerequisite',
    current: () => true,
    mode: 'test' as const
  }
  await expect(
    runConnectorAuthoringValidation({ ...input, phase: 'fictive' })
  ).resolves.toMatchObject({
    success: true,
    report: { status: 'fixtures-validated' }
  })
  await expect(
    runConnectorAuthoringValidation({ ...input, phase: 'portail' })
  ).resolves.toMatchObject({
    success: false,
    report: { status: 'waiting', code: 'live-cart-test-required', failurePhase: 'recette-portail' }
  })
  await expect(
    runConnectorAuthoringValidation({ ...input, mode: 'delivery' })
  ).resolves.toMatchObject({
    success: false,
    report: { status: 'waiting', code: 'live-cart-test-required' }
  })
  await expect(
    runConnectorAuthoringValidation({ ...input, phase: 'portail', liveCart: true })
  ).resolves.toMatchObject({
    success: false,
    report: { code: 'portal-read-failed' }
  })
})
