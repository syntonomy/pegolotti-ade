import { expect, it, vi } from 'vitest'

const test = vi.hoisted(() => {
  const specialist = {
    id: 'stocks',
    name: 'Agent Stocks',
    hostId: 'local',
    agent: 'codex',
    permissionMode: 'ask'
  }
  const principal = { id: 'principal', name: 'Assistant Pegolotti' }
  return {
    specialist,
    principal,
    prepare: vi.fn(async () => specialist),
    ensure: vi.fn(async () => {}),
    delegate: vi.fn(async () => ({ dispatchId: 'dispatch-a' })),
    read: vi.fn((bot: { id: string }) => bot.id === 'stocks')
  }
})

vi.mock('../../shared/bots/pegolotti-supplier-access', () => ({
  hasPegolottiSupplierReadAccess: test.read
}))
vi.mock('./pegolotti-assistant-provisioning', () => ({
  prepareConditionsAssistant: test.prepare,
  prepareDiscoveryAssistant: test.prepare,
  prepareInvoicesAssistant: test.prepare,
  prepareOrdersAssistant: test.prepare,
  preparePriceWatchAssistant: test.prepare,
  prepareProductsAssistant: test.prepare,
  preparePurchasingAssistant: test.prepare,
  prepareRecipesAssistant: test.prepare,
  prepareStocksAssistant: test.prepare,
  prepareSuppliersAssistant: test.prepare,
  prepareTreasuryAssistant: test.prepare
}))
vi.mock('../bots/bot-chat-session', () => ({ runtimeBotChats: () => ({ ensure: test.ensure }) }))
vi.mock('../pegolotti/pegolotti-native-delegation', () => ({
  delegatePegolottiNativeTask: test.delegate
}))
vi.mock('./pegolotti-codex-principal-origin', () => ({
  pegolottiPrincipalToolOrigin: () => ({
    profileId: 'restaurant',
    principal: () => test.principal,
    call: () => ({
      caller: async () => ({ sessionId: 'principal-session' }),
      requestId: 'native-call',
      isCurrent: () => true
    })
  })
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: () => ({
    liveSupplierIds: () => ['connector-a61e74ab29831c67'],
    supplierDirectory: () => [{ id: 'connector-a61e74ab29831c67', name: 'Halal Food Service' }]
  })
}))
vi.mock('./pegolotti-commercial-extension-access', () => ({
  requirePegolottiCommercialAccess: async () => () => undefined
}))

import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { pegolottiCodexBusinessDelegation } from './pegolotti-codex-business-delegation'

it('routes the request to the official specialist only after both supplier mandates cover it', async () => {
  test.specialist.hostId = LOCAL_EXECUTION_HOST_ID
  const runtime = { bots: { list: () => [test.specialist] } }
  const resolver = pegolottiCodexBusinessDelegation(runtime as never)
  const tool = resolver({} as never)
  expect(tool).toBeDefined()
  const input = {
    arguments: {
      agent: 'stocks',
      titre: 'Comptage farine',
      demande: 'Enregistrer 12 kg de farine.'
    }
  }
  expect(await tool?.invoke(input as never)).toMatchObject({ success: false })
  expect(test.delegate).not.toHaveBeenCalled()

  test.read.mockReturnValue(true)
  expect(await tool?.invoke(input as never)).toMatchObject({ success: true })
  expect(test.ensure).toHaveBeenCalledWith('stocks')
  expect(test.delegate).toHaveBeenCalledWith(
    expect.objectContaining({ runtime, profileId: 'restaurant' }),
    expect.objectContaining({ requestId: 'native-call' }),
    expect.objectContaining({
      title: 'Comptage farine',
      instructions: expect.arrayContaining(['Enregistrer 12 kg de farine.'])
    })
  )
})

it('resolves a supplier display name to its connector and lists the valid suppliers otherwise', async () => {
  test.read.mockReturnValue(true)
  test.delegate.mockClear()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tool only reads the bot list
  const tool = pegolottiCodexBusinessDelegation({
    bots: { list: () => [test.specialist] }
  } as never)({} as never)
  const call = (fournisseurs: string[]) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tool only reads the arguments
    tool?.invoke({
      arguments: { agent: 'produits', titre: 'Fiches', demande: 'Revoir.', fournisseurs }
    } as never)

  expect(await call(['halal food service'])).toMatchObject({ success: true })
  expect(test.delegate).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({
      subject: JSON.stringify({
        agent: 'produits',
        demande: 'Revoir.',
        fournisseurs: ['connector-a61e74ab29831c67']
      })
    })
  )
  test.delegate.mockClear()
  expect(await call(['Metro'])).toEqual({
    success: false,
    text: expect.stringContaining('(connector-a61e74ab29831c67)')
  })
  expect(test.delegate).not.toHaveBeenCalled()
})
