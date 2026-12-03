import { beforeEach, expect, it, vi } from 'vitest'
import { readPegolottiConnectorLifecycleChatCard } from '../../shared/pegolotti-connector-lifecycle-chat'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiCodexConnectorLifecycleTool } from './pegolotti-codex-connector-lifecycle-tool'

const host = vi.hoisted(() => ({
  principal: vi.fn(),
  directory: vi.fn(),
  archives: vi.fn(),
  lifecycle: vi.fn(),
  settings: vi.fn()
}))
vi.mock('./pegolotti-codex-principal-origin', () => ({
  pegolottiPrincipalToolOrigin: host.principal
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: () => ({ supplierDirectory: host.directory })
}))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => ({ archived: host.archives })
}))
vi.mock('../pegolotti/connector-lifecycle', () => ({ readConnectorLifecycle: host.lifecycle }))
vi.mock('./main-process-state', () => ({
  mainProcessState: { store: { getSettings: host.settings } }
}))

const profileId = 'restaurant'
const supplierId = 'connector-a01b02c03d04e05f'
const supplierName = 'Marché d’Essai'
const version = { dispatchId: 'ctx-active', commit: '735a'.repeat(10), revision: 2 }
const previous = { dispatchId: 'ctx-previous', commit: '3acc'.repeat(10) }
const runtime = {} as OrcaRuntimeService
const origin = { sessionId: 'native-principal', workspaceId: 'folder-assistant', fence: 3 }
const call = (arguments_: unknown) => ({
  ...origin,
  acquisitionGeneration: 'generation-1',
  threadId: 'thread-local',
  turnId: 'turn-local',
  callId: 'call-local',
  arguments: arguments_,
  signal: new AbortController().signal
})

beforeEach(() => {
  vi.resetAllMocks()
  host.directory.mockReturnValue([{ id: supplierId, name: supplierName }])
  host.archives.mockReturnValue([])
  host.lifecycle.mockReturnValue({ status: 'active', version, previous })
  host.settings.mockReturnValue({ pegolottiExpertMode: false })
})

it('pins the connector selected by its display name to the principal and the active version', async () => {
  const resolve = pegolottiCodexConnectorLifecycleTool(runtime)
  expect(resolve(origin)).toBeUndefined()
  host.principal.mockReturnValue({
    profileId,
    call: () => ({ isCurrent: () => true, caller: async () => true })
  })
  const result = await resolve(origin)!.invoke(
    call({ fournisseur: "marché d'essai", action: 'archiver' })
  )
  expect(result.success).toBe(true)
  expect(readPegolottiConnectorLifecycleChatCard(result.text)).toEqual({
    kind: 'connector-lifecycle',
    profileId,
    supplierId,
    supplierName,
    action: 'archiver',
    expected: { status: 'active', version, previous }
  })
})

it('distinguishes the previous active version from the native reinstall of an archived supplier', async () => {
  host.principal.mockReturnValue({
    profileId,
    call: () => ({ isCurrent: () => true, caller: async () => true })
  })
  const tool = pegolottiCodexConnectorLifecycleTool(runtime)(origin)!
  const restore = call({ fournisseur: supplierName, action: 'restaurer' })
  expect((await tool.invoke(restore)).success).toBe(false)
  host.settings.mockReturnValue({ pegolottiExpertMode: true })
  const previousResult = await tool.invoke(restore)
  expect(readPegolottiConnectorLifecycleChatCard(previousResult.text)?.expected).toEqual({
    status: 'active',
    version,
    previous
  })

  const archived = { status: 'archived', origin: 'https://portail.example.com' }
  host.settings.mockReturnValue({ pegolottiExpertMode: false })
  host.directory.mockReturnValue([])
  host.archives.mockReturnValue([{ id: supplierId, adapter: { name: supplierName } }])
  host.lifecycle.mockReturnValue(archived)
  const archivedResult = await tool.invoke(restore)
  expect(readPegolottiConnectorLifecycleChatCard(archivedResult.text)?.expected).toEqual(archived)
})
