import { beforeEach, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../bots/bot.test-fixture'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiCodexInvoiceTool } from './pegolotti-codex-invoice-tool'

const fixtures = vi.hoisted(() => {
  const runtime = { bots: { list: vi.fn() }, getOrchestrationDb: vi.fn() }
  const lookup = vi.fn()
  return {
    runtime,
    state: { activeOrcaProfile: { profile: { id: 'restaurant' } }, runtime },
    lookup,
    host: { deps: { store: { getRecord: lookup } } },
    service: vi.fn(),
    prepare: vi.fn(),
    readRecord: vi.fn(),
    ensure: vi.fn(),
    delegate: vi.fn()
  }
})

vi.mock('./main-process-state', () => ({ mainProcessState: fixtures.state }))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => fixtures.host
}))
vi.mock('./pegolotti-ipc', () => ({ getPegolottiServiceForProfile: fixtures.service }))
vi.mock('./pegolotti-invoice-delegation-ipc', () => ({
  publishPegolottiInvoiceDelegationRecorded: vi.fn()
}))
vi.mock('./pegolotti-assistant-provisioning', () => ({
  prepareInvoicesAssistant: fixtures.prepare
}))
vi.mock('../bots/bot-chat-session', () => ({
  runtimeBotChats: () => ({ ensure: fixtures.ensure })
}))
vi.mock('../pegolotti/pegolotti-invoice-delegation', () => ({
  delegatePegolottiInvoiceProgress: fixtures.delegate
}))
vi.mock('../runtime/rpc/orchestration/callers/orchestration-session-caller', () => ({
  readActingSessionRecord: fixtures.readRecord
}))
vi.mock('../runtime/orchestration/addressing/orchestration-party', () => ({
  resolveOrcaSessionParty: (sessionId: string) => ({
    address: `session:${sessionId}`,
    orcaSessionId: sessionId,
    terminalHandle: null,
    paneKey: null
  })
}))

const principal = makeTestBot({
  id: 'principal',
  name: 'Assistant Pegolotti',
  folderWorkspaceId: 'assistant',
  agent: 'codex',
  pegolottiManagedRole: 'main-assistant',
  pegolottiConnectorReadAccess: { metro: false }
})
const specialist = makeTestBot({
  id: 'billing',
  name: 'Agent Factures',
  folderWorkspaceId: 'invoices',
  pegolottiManagedRole: 'invoices',
  templateId: 'pegolotti-factures',
  pegolottiConnectorReadAccess: { metro: false }
})
const origin = {
  sessionId: 'principal-native',
  workspaceId: folderWorkspaceKey('assistant'),
  fence: 3
}
const runtime = fixtures.runtime as unknown as OrcaRuntimeService
const sourceRecord = {
  location: { workspaceId: origin.workspaceId },
  lease: {
    runtimeFence: origin.fence,
    claimStatus: 'live',
    handoffStage: null,
    unreconciled: false,
    ownerProcess: { pid: 100 }
  }
}

function nativeCall() {
  return {
    ...origin,
    acquisitionGeneration: 'acquisition-3',
    threadId: 'thread-3',
    turnId: 'turn-2',
    callId: 'call-7',
    arguments: { supplierId: 'metro' },
    signal: new AbortController().signal
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  fixtures.state.activeOrcaProfile.profile.id = 'restaurant'
  fixtures.runtime.bots.list.mockReturnValue([principal, specialist])
  fixtures.service.mockReturnValue({
    liveSupplierIds: () => ['metro'],
    supplierName: () => 'METRO'
  })
  fixtures.prepare.mockResolvedValue(specialist)
  fixtures.ensure.mockResolvedValue('invoices-native')
  fixtures.lookup.mockReturnValue(sourceRecord)
  fixtures.readRecord.mockResolvedValue({
    sessionId: origin.sessionId,
    record: sourceRecord
  })
  fixtures.delegate.mockResolvedValue({ taskId: 'task-7', dispatchId: 'dispatch-2' })
})

it('delegates METRO invoices from the native principal without a supplier grant', async () => {
  const resolve = pegolottiCodexInvoiceTool(runtime)
  expect(resolve({ ...origin, workspaceId: folderWorkspaceKey('invoices') })).toBeUndefined()
  const tool = resolve(origin)!
  const call = nativeCall()
  const first = await tool.invoke(call)
  await tool.invoke(call)
  expect(first.success, first.text).toBe(true)
  expect(JSON.parse(first.text)).toEqual({
    profileId: 'restaurant',
    supplierId: 'metro',
    supplierName: 'METRO',
    delegatorName: 'Assistant Pegolotti',
    recipientName: 'Agent Factures',
    taskId: 'task-7',
    dispatchId: 'dispatch-2'
  })
  expect(fixtures.delegate).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ profileId: 'restaurant' }),
    expect.objectContaining({
      caller: expect.objectContaining({
        sessionId: 'principal-native',
        workspaceId: origin.workspaceId
      }),
      supplierId: 'metro',
      recipientBotId: 'billing',
      requestId: fixtures.delegate.mock.calls[1]![1].requestId
    })
  )
})

it('refuses a different session, a replaced lease and a changed profile before dispatch', async () => {
  const tool = pegolottiCodexInvoiceTool(runtime)(origin)!
  const call = nativeCall()
  expect((await tool.invoke({ ...call, sessionId: 'unrelated' })).success).toBe(false)
  expect(fixtures.service).not.toHaveBeenCalled()
  fixtures.readRecord.mockResolvedValueOnce({
    sessionId: origin.sessionId,
    record: { ...sourceRecord, lease: { ...sourceRecord.lease, runtimeFence: 4 } }
  })
  expect((await tool.invoke(call)).success).toBe(false)
  expect(fixtures.prepare).not.toHaveBeenCalled()
  expect(fixtures.ensure).not.toHaveBeenCalled()
  fixtures.state.activeOrcaProfile.profile.id = 'another-restaurant'
  expect((await tool.invoke(call)).success).toBe(false)
  expect(fixtures.delegate).not.toHaveBeenCalled()
})
