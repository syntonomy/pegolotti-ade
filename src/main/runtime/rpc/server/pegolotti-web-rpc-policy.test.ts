import { expect, it, vi } from 'vitest'
import { PEGOLOTTI_INVOICES_TEMPLATE } from '../../../../shared/bots/bot-template-catalog/pegolotti'
import type { RpcContext } from '../core'
import { bindPegolottiMobileSuppliers, PEGOLOTTI_MOBILE_METHODS } from '../methods/pegolotti-mobile'
import { mintTokenDevice } from './pairing/device-credential'
import { planDeviceKeyFork } from './pairing/device-key-fork'
import { mayAccessPegolottiWeb } from './pegolotti-web-rpc-policy'

const factures = {
  id: 'invoices',
  name: 'Agent Factures',
  pegolottiManagedRole: 'invoices',
  templateId: PEGOLOTTI_INVOICES_TEMPLATE,
  chatSessionId: 'invoices-chat'
}

it('keeps browser access on the encrypted Pegolotti path and limits specialist access to reading', () => {
  const runtime = {
    bots: {
      list: () => [
        { id: 'main', pegolottiManagedRole: 'main-assistant', chatSessionId: 'main-chat' },
        factures,
        { ...factures, id: 'custom', templateId: 'custom-template', chatSessionId: 'custom-chat' }
      ]
    }
  } as unknown as RpcContext['runtime']
  bindPegolottiMobileSuppliers(
    runtime,
    () => {
      throw new Error('This test only checks admission')
    },
    'restaurant'
  )
  const ordinary = mintTokenDevice('Phone', 'mobile', 'network', [])
  const offer = mintTokenDevice('Safari', 'mobile', 'this-computer', [], {
    pegolottiWebProfileId: 'restaurant',
    offerTtlMs: 600_000
  })
  const { entry: browser } = planDeviceKeyFork(
    [offer],
    offer.deviceId,
    'key',
    'Safari',
    Date.parse('2026-12-01T00:00:00Z')
  )
  const request = (method: string, params: unknown = {}) => ({
    id: 'req',
    authToken: '',
    method,
    params
  })
  expect(mayAccessPegolottiWeb(ordinary, false, true, runtime, request('status.get'))).toBe(true)
  expect(mayAccessPegolottiWeb(ordinary, true, true, runtime, request('status.get'))).toBe(false)
  expect(mayAccessPegolottiWeb(offer, true, true, runtime, request('status.get'))).toBe(true)
  expect(
    mayAccessPegolottiWeb(offer, true, true, runtime, request('status.get'), offer.offerExpiresAt)
  ).toBe(false)
  expect(
    mayAccessPegolottiWeb(offer, true, true, runtime, request('pegolotti.mobile.status'))
  ).toBe(false)
  expect(
    mayAccessPegolottiWeb(browser, true, true, runtime, request('pegolotti.mobile.status'))
  ).toBe(true)
  expect(
    mayAccessPegolottiWeb(browser, true, false, runtime, request('pegolotti.mobile.status'))
  ).toBe(false)
  expect(
    mayAccessPegolottiWeb(
      { ...browser, pegolottiWebProfileId: 'other' },
      true,
      true,
      runtime,
      request('pegolotti.mobile.status')
    )
  ).toBe(false)
  expect(mayAccessPegolottiWeb(browser, true, true, runtime, request('terminal.send'))).toBe(false)
  for (const method of [
    'pegolotti.web.orders',
    'pegolotti.web.catalogue',
    'pegolotti.web.supplier.overview',
    'pegolotti.web.supplier.invoicePdf',
    'pegolotti.web.activity.subscribe'
  ]) {
    expect(mayAccessPegolottiWeb(browser, true, true, runtime, request(method))).toBe(true)
    expect(mayAccessPegolottiWeb(browser, true, false, runtime, request(method))).toBe(false)
    expect(mayAccessPegolottiWeb(browser, false, true, runtime, request(method))).toBe(false)
    expect(mayAccessPegolottiWeb(offer, true, true, runtime, request(method))).toBe(false)
    expect(mayAccessPegolottiWeb(ordinary, false, true, runtime, request(method))).toBe(false)
    expect(
      mayAccessPegolottiWeb(
        { ...browser, pegolottiWebProfileId: 'other' },
        true,
        true,
        runtime,
        request(method)
      )
    ).toBe(false)
    expect(
      mayAccessPegolottiWeb(browser, true, true, runtime, {
        ...request(method),
        executionHost: 'remote'
      })
    ).toBe(false)
  }
  expect(
    mayAccessPegolottiWeb(browser, true, true, runtime, request('runtime.clientEvents.subscribe'))
  ).toBe(false)
  expect(
    mayAccessPegolottiWeb(
      browser,
      true,
      true,
      runtime,
      request('bots.chat.open', { botId: 'main' })
    )
  ).toBe(true)
  expect(
    mayAccessPegolottiWeb(
      browser,
      true,
      true,
      runtime,
      request('bots.chat.open', { botId: 'other' })
    )
  ).toBe(false)
  expect(
    mayAccessPegolottiWeb(
      browser,
      true,
      true,
      runtime,
      request('agentSession.subscribe', { sessionId: 'other-chat' })
    )
  ).toBe(false)
  expect(
    mayAccessPegolottiWeb(
      browser,
      true,
      true,
      runtime,
      request('agentSession.subscribe', { sessionId: 'invoices-chat' })
    )
  ).toBe(true)
  for (const [method, params] of [
    ['agentSession.history', { sessionId: 'custom-chat' }],
    ['bots.chat.open', { botId: 'invoices' }],
    ['agentSession.respondToApproval', { sessionId: 'invoices-chat' }],
    ['agentSession.send', { envelope: { sessionId: 'invoices-chat' } }]
  ] as const) {
    expect(mayAccessPegolottiWeb(browser, true, true, runtime, request(method, params))).toBe(false)
  }
})

it('returns paired web progress while preserving ordinary mobile status and revoking the old reader on rebind', async () => {
  type ReadSuppliers = Parameters<typeof bindPegolottiMobileSuppliers>[1]
  const supplier = { id: 'connector-0011223344556677', name: 'Fournisseur local' } as const
  const unexpectedRead = (): never => {
    throw new Error('This test only reads the supplier directory')
  }
  const readSuppliers: ReadSuppliers = () => ({
    supplierDirectory: () => [supplier],
    supplierMobileOverview: unexpectedRead,
    supplierMobileInvoicePdf: unexpectedRead,
    mobileOrders: unexpectedRead,
    get commerce() {
      return unexpectedRead()
    }
  })
  const runtime = { bots: { list: () => [factures] } } as unknown as RpcContext['runtime']
  const activity = {
    invoiceAnalysis: { supplierName: 'Grossiste', completed: 8, total: 332 },
    productReview: null
  }
  const readActivity = vi.fn(async () => activity)
  bindPegolottiMobileSuppliers(runtime, readSuppliers, 'restaurant', readActivity)
  const status = PEGOLOTTI_MOBILE_METHODS[0]
  const ordinary = {
    runtime,
    pairedDeviceId: 'phone',
    callerScope: { kind: 'mobile' }
  } as RpcContext
  const web = {
    ...ordinary,
    callerScope: { kind: 'mobile', pegolottiWeb: true, pegolottiWebProfileId: 'restaurant' }
  } as RpcContext
  await expect(status.handler({}, ordinary)).resolves.toEqual({})
  expect(readActivity).not.toHaveBeenCalled()
  await expect(status.handler({}, web)).resolves.toEqual({
    activity,
    activityStreaming: true,
    teamChannels: [{ sessionId: 'invoices-chat', name: 'Agent Factures' }],
    suppliers: [supplier]
  })
  bindPegolottiMobileSuppliers(runtime, readSuppliers, 'replacement')
  await expect(status.handler({}, web)).resolves.toEqual({})
  expect(readActivity).toHaveBeenCalledTimes(1)
})
