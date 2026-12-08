import { beforeEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { pegolottiCodexConnectorPortalTool } from './pegolotti-codex-connector-portal-tool'

const fixture = vi.hoisted(() => ({
  revision: 1,
  account: 'attached-account',
  current: true,
  active: 'ctx_0123456789ab',
  status: 'dispatched',
  progress: vi.fn(),
  read: vi.fn(),
  rendered: vi.fn()
}))
vi.mock('./pegolotti-codex-connector-worker-origin', () => ({
  pegolottiCodexConnectorWorkerOrigin: async () => ({
    profileId: 'restaurant',
    dispatchId: 'ctx_abcdef012345',
    request: {
      taskId: 'task_0123456789ab',
      runId: 'run-native',
      status: fixture.status,
      origin: 'https://supplier.example.com',
      portal: 'https://supplier.example.com/',
      repair: { supplierId: 'connector-0123456789abcdef', replacesDispatchId: 'ctx_0123456789ab' }
    },
    isCurrent: () => fixture.current,
    isCoordinatorCurrent: () => fixture.current
  })
}))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => ({
    revision: () => fixture.revision,
    activeDelivery: async () => ({
      dispatchId: fixture.active,
      manifest: {
        version: 1,
        name: 'Fournisseur fictif',
        origin: 'https://supplier.example.com',
        routes: { account: '/compte' }
      }
    })
  })
}))
vi.mock('../pegolotti/supplier-connectors', () => ({
  createSupplierConnector: () => ({
    session: { read: fixture.read, readRenderedDocument: fixture.rendered, close: () => {} },
    adapter: { verifyAccount: async () => fixture.account }
  })
}))
vi.mock('../pegolotti/connector-portal-observation', () => ({
  createConnectorObservationSession: () => ({
    session: { close: () => {} },
    scriptPages: new Map()
  })
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: () => ({ verifyConnectorPortalAccount: async () => {} })
}))
vi.mock('./pegolotti-codex-connector-observation-actions', () => ({}))
vi.mock('../pegolotti/connector-portal-onboarding', () => ({}))
vi.mock('./pegolotti-codex-connector-progress', () => ({
  readConnectorImportProgress: fixture.progress
}))
vi.mock('./pegolotti-codex-connector-workflow-observation', () => ({
  checkpointConnectorPortalObservation: async () => {}
}))

beforeEach(() => {
  fixture.revision = 1
  fixture.account = 'attached-account'
  fixture.current = true
  fixture.active = 'ctx_0123456789ab'
  fixture.status = 'dispatched'
  fixture.progress.mockReset()
})

it('allows native repair reads and discards results after an account or active-delivery change', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the current task reader is used at this tool boundary.
  const runtime = {
    getOrchestrationDb: () => ({ getTask: () => ({ status: 'dispatched' }) })
  } as unknown as OrcaRuntimeService
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the origin authority is replaced at its own boundary.
  const logs = () => ({}) as PegolottiLogStore
  const origin = { sessionId: 'worker', workspaceId: 'connector-folder', fence: 7 }
  const invoke = (arguments_: unknown) => ({
    ...origin,
    arguments: arguments_,
    signal: new AbortController().signal,
    acquisitionGeneration: 'acquisition',
    threadId: 'thread',
    turnId: 'turn',
    callId: 'call'
  })
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, logs)(origin))!
  fixture.read.mockImplementation(async () => {
    const response = new Response(
      '<main><h1>Panier</h1> <p>Minimum de commande : 50 unités.</p></main>',
      {
        headers: { 'content-type': 'text/html' }
      }
    )
    Object.defineProperty(response, 'url', {
      value: 'https://supplier.example.com/panier?action=show'
    })
    return response
  })
  const read = await tool.invoke(invoke({ chemin: '/panier?action=show' }))
  expect(read.success).toBe(true)
  expect(JSON.parse(read.text)).toMatchObject({
    text: 'Panier Minimum de commande : 50 unités.',
    queryKeys: ['action']
  })
  fixture.rendered.mockResolvedValue('<main>Minimum de commande : 50 unités.</main>')
  expect(
    (await tool.invoke(invoke({ pageRendue: { action: 'ouvrir', chemin: '/panier' } }))).success
  ).toBe(true)
  for (const action of [{ connexion: true }, { activer: 'easycmd' }, { sitePublic: {} }]) {
    expect((await tool.invoke(invoke(action))).success).toBe(false)
  }
  fixture.read.mockImplementation(async () => {
    fixture.account = 'other-account'
    return Object.defineProperty(
      new Response('{}', { headers: { 'content-type': 'application/json' } }),
      'url',
      { value: 'https://supplier.example.com/compte' }
    )
  })
  expect((await tool.invoke(invoke({ chemin: '/compte' }))).success).toBe(false)
  fixture.rendered.mockImplementation(async () => {
    fixture.revision++
    return '<main>OLD SOURCE</main>'
  })
  const stale = await tool.invoke(invoke({ pageRendue: { action: 'ouvrir', chemin: '/panier' } }))
  expect(stale.success).toBe(false)
  expect(stale.text).not.toContain('OLD SOURCE')
  fixture.active = 'ctx_111111111111'
  expect((await tool.invoke(invoke({ chemin: '/compte' }))).success).toBe(false)
})

it('follows a completed repair without reopening its replaced portal and rejects stale progress', async () => {
  fixture.status = 'completed'
  fixture.active = 'ctx_abcdef012345'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this boundary only reads the task status; portal and origin dependencies have dedicated fixtures.
  const runtime = {
    getOrchestrationDb: () => ({ getTask: () => ({ status: fixture.status }) })
  } as unknown as OrcaRuntimeService
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the origin authority is replaced at its own boundary.
  const logs = () => ({}) as PegolottiLogStore
  const origin = { sessionId: 'worker', workspaceId: 'connector-folder', fence: 7 }
  const call = (arguments_: unknown) => ({
    ...origin,
    arguments: arguments_,
    signal: new AbortController().signal,
    acquisitionGeneration: 'acquisition',
    threadId: 'thread',
    turnId: 'turn',
    callId: 'call'
  })
  const result = {
    success: true,
    text: '{"activation":{"status":"activated"},"import":{"status":"complete"}}'
  }
  fixture.progress.mockResolvedValue(result)
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, logs)(origin))!
  expect(await tool.invoke(call({ suivi: true }))).toEqual(result)
  expect((await tool.invoke(call({ chemin: '/compte' }))).success).toBe(false)
  expect((await tool.invoke(call({ connexion: true }))).success).toBe(false)
  fixture.progress.mockImplementation(async () => {
    fixture.current = false
    return result
  })
  expect((await tool.invoke(call({ suivi: true }))).success).toBe(false)
})
