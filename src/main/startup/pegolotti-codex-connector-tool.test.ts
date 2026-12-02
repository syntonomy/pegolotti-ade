import { beforeEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import { pegolottiCodexConnectorTool } from './pegolotti-codex-connector-tool'

const host = vi.hoisted(() => ({ origin: vi.fn(), coordinator: vi.fn(), request: vi.fn() }))
vi.mock('./pegolotti-codex-principal-origin', () => ({ pegolottiPrincipalToolOrigin: host.origin }))
vi.mock('./pegolotti-codex-maintenance-origin', () => ({
  pegolottiCodexMaintenanceOrigin: host.coordinator
}))
vi.mock('./pegolotti-connector-request-ipc', () => ({
  requestPegolottiConnectorInProfile: host.request
}))

const runtime = {} as OrcaRuntimeService
const getLogs = () => ({}) as PegolottiLogStore
const origin = { sessionId: 'native-principal', workspaceId: 'folder-assistant', fence: 3 }
const target = {
  name: 'Comptoir de recette',
  portal: 'https://recette-fournisseur.example.com/shop'
}
const task = {
  task: { runId: 'run-public-recipe', taskId: 'task_83b24f6e701b', status: 'dispatched' },
  agent: 'started'
}

function call(args: unknown = target) {
  return {
    ...origin,
    acquisitionGeneration: 'generation-1',
    threadId: 'thread-local',
    turnId: 'turn-local',
    callId: 'call-local',
    arguments: args,
    signal: new AbortController().signal
  }
}

beforeEach(() => {
  vi.resetAllMocks()
})

it('uses the same connector request command as the desktop and returns its recorded native task', async () => {
  const isCurrent = () => true
  host.origin.mockReturnValue({
    profileId: 'restaurant',
    call: () => ({ isCurrent, caller: async () => ({}) })
  })
  host.request.mockResolvedValue(task)
  const resolve = pegolottiCodexConnectorTool(runtime, getLogs)
  const tool = resolve(origin)!
  const result = await tool.invoke(call())
  expect(host.origin).toHaveBeenCalledExactlyOnceWith(runtime, origin)
  expect(host.request).toHaveBeenCalledExactlyOnceWith(
    runtime,
    'restaurant',
    target,
    getLogs,
    isCurrent
  )
  expect(result.success).toBe(true)
  expect(JSON.parse(result.text)).toEqual({
    kind: 'connector-request',
    profileId: 'restaurant',
    name: 'Comptoir de recette',
    ...task
  })
})

it('refuses extra fields, a lost session lease and a call without source authority', async () => {
  const resolve = pegolottiCodexConnectorTool(runtime, getLogs)
  expect(resolve(origin)).toBeUndefined()
  let current = true
  host.origin.mockReturnValue({
    profileId: 'restaurant',
    call: () => ({
      isCurrent: () => current,
      caller: async () => {
        current = false
        return { sessionId: origin.sessionId }
      }
    })
  })
  const tool = resolve(origin)!
  expect((await tool.invoke(call({ ...target, attachment: 'unexpected-field' }))).success).toBe(
    false
  )
  expect((await tool.invoke(call())).success).toBe(false)
  expect(host.request).not.toHaveBeenCalled()
})

it('admits a connector request from the current connector coordinator and refuses the maintenance role', async () => {
  const resolve = pegolottiCodexConnectorTool(runtime, getLogs)
  const current = {
    profileId: 'restaurant',
    call: () => ({ isCurrent: () => true, caller: async () => true })
  }
  host.coordinator.mockReturnValue({ ...current, role: 'maintenance' })
  expect(resolve(origin)).toBeUndefined()
  expect(host.request).not.toHaveBeenCalled()
  host.coordinator.mockReturnValue({ ...current, role: 'connectors' })
  host.request.mockResolvedValue(task)
  const result = await resolve(origin)!.invoke(call())
  expect(result.success).toBe(true)
  expect(host.request).toHaveBeenCalledExactlyOnceWith(
    runtime,
    'restaurant',
    target,
    getLogs,
    expect.any(Function)
  )
})
