import { beforeEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import {
  pegolottiMaintenanceContext,
  openPegolottiMaintenanceTask,
  runPegolottiMaintenanceTask
} from './pegolotti-maintenance-operations'

const ports = vi.hoisted(() => {
  const state: {
    runtime: unknown
    activeOrcaProfile: { profile: { id: string } }
    store: unknown
  } = { runtime: null, activeOrcaProfile: { profile: { id: 'restaurant' } }, store: {} }
  return {
    allowed: true,
    revision: 1,
    logRevision: 0,
    hasNative: true,
    activeDispatch: 'ctx_111111111111',
    origin: true,
    afterSharing: () => {},
    settings: {
      pegolottiExpertMode: false,
      pegolottiAiSharingConsents: {
        destination: { disclosureVersion: 1, grantedAt: '2026-01-01T00:00:00.000Z' }
      }
    },
    coordinator: {
      sessionId: 'native-session',
      workspaceId: 'folder:native',
      runId: 'run_native',
      connectorMode: 'native' as const
    },
    state,
    incident: {
      id: '01234567-89ab-4def-8123-456789abcdef',
      code: 'incompatible-response' as const,
      operation: 'collection' as const,
      supplierId: 'connector-0123456789abcdef' as const,
      category: 'incident' as const,
      build: 'fixture',
      firstAt: '',
      lastAt: '',
      occurrences: 1,
      runId: null,
      httpStatus: null,
      retryAt: null
    }
  }
})
vi.mock('./main-process-state', () => ({ mainProcessState: ports.state }))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorDirectoryForProfile: () => '/fixture/native-profile',
  pegolottiConnectorStoreForProfile: () => ({
    revision: () => ports.revision,
    activeDelivery: async () => ({ dispatchId: ports.activeDispatch, manifest: { version: 1 } })
  }),
  refreshPegolottiConnectorActivation: () => {}
}))
vi.mock('./pegolotti-connector-coordinator-snapshot', () => ({
  readPegolottiCoordinatorSnapshot: async () => {
    const revision = ports.revision
    const logRevision = ports.logRevision
    return {
      coordinators: ports.hasNative ? [ports.coordinator] : [],
      isCurrent: () => revision === ports.revision && logRevision === ports.logRevision
    }
  }
}))
vi.mock('../pegolotti/connector-ai-sharing', () => ({
  readPegolottiConnectorSharingRequirement: async () => {
    ports.afterSharing()
    return ports.allowed
      ? null
      : { profileId: 'restaurant', agent: 'codex', workspaceId: 'folder:native' }
  }
}))
vi.mock('../pegolotti/connector-authoring-coordinator', () => ({
  preparePegolottiConnectorCoordinator: () => {
    if (ports.hasNative) {
      throw new Error('An existing native coordinator must not require Git or a new conversation.')
    }
    ports.hasNative = true
    ports.revision++
    ports.logRevision++
    return ports.coordinator
  }
}))
vi.mock('./pegolotti-maintenance-delivery-proof', () => ({
  pegolottiMaintenanceDeliveryProof: (_logs: unknown, current: () => boolean) => ({
    isCurrent: current,
    assertCurrent: () => {
      if (!current()) {
        throw new Error('Changed')
      }
    },
    journal: {}
  })
}))
vi.mock('../pegolotti/connector-onboarding', () => ({
  readPegolottiConnectorRepairTask: () => null,
  requestPegolottiConnectorRepair: async (
    _runtime: unknown,
    coordinator: unknown,
    _log: unknown,
    current: () => boolean
  ) => {
    if (coordinator !== ports.coordinator || !current()) {
      throw new Error('Wrong native authority')
    }
    return {
      task: { runId: 'run_native', taskId: 'task_123456abcdef', status: 'dispatched' },
      agent: 'started'
    }
  }
}))
vi.mock('../pegolotti/incident-orchestration', () => ({
  openPegolottiIncidentTask: () => {
    throw new Error('A native connector incident must not create a developer task.')
  },
  startPegolottiMaintenanceWorker: () => {
    throw new Error('A native connector incident must not start a developer worker.')
  }
}))
vi.mock('./pegolotti-incident-dispatch', () => ({ publishPegolottiLogs: () => {} }))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Runtime work is confined to the mocked coordinator and launch ports above.
const runtime = {} as OrcaRuntimeService
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The mocked journal needs only these reads; delivery storage is replaced above.
const logs = {
  get coordinatorRevision() {
    return ports.logRevision
  },
  get: async () => ports.incident,
  maintenance: async () => ({ coordinator: null, automaticSince: null })
} as unknown as PegolottiLogStore

beforeEach(() => {
  ports.allowed = true
  ports.origin = true
  ports.revision = 1
  ports.logRevision = 0
  ports.hasNative = true
  ports.activeDispatch = 'ctx_111111111111'
  ports.afterSharing = () => {}
  ports.settings.pegolottiAiSharingConsents.destination.grantedAt = '2026-01-01T00:00:00.000Z'
  ports.state.runtime = runtime
  ports.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
  ports.state.store = { isPegolottiDesktopProfile: () => true, getSettings: () => ports.settings }
})

it('opens and starts a business connector repair with existing native authority and no developer maintenance setup', async () => {
  const context = await pegolottiMaintenanceContext(
    runtime,
    'restaurant',
    logs,
    ports.incident.id,
    () => ports.origin
  )
  expect(context).toMatchObject({
    business: true,
    coordinator: { connectorMode: 'native', workspaceId: 'folder:native' }
  })
  await expect(openPegolottiMaintenanceTask(context)).resolves.toMatchObject({
    runId: 'run_native',
    taskId: 'task_123456abcdef'
  })
  await expect(runPegolottiMaintenanceTask(context)).resolves.toMatchObject({
    runId: 'run_native',
    taskId: 'task_123456abcdef'
  })
  expect(ports.settings.pegolottiExpertMode).toBe(false)
})

it('rejects missing sharing permission, active-source replacement and later authority changes without developer fallback', async () => {
  ports.allowed = false
  await expect(
    pegolottiMaintenanceContext(runtime, 'restaurant', logs, ports.incident.id)
  ).rejects.toThrow()
  ports.allowed = true
  ports.afterSharing = () => {
    ports.activeDispatch = 'ctx_222222222222'
    ports.revision++
  }
  await expect(
    pegolottiMaintenanceContext(runtime, 'restaurant', logs, ports.incident.id)
  ).rejects.toThrow()
  ports.afterSharing = () => {}
  const context = await pegolottiMaintenanceContext(
    runtime,
    'restaurant',
    logs,
    ports.incident.id,
    () => ports.origin
  )
  ports.settings.pegolottiAiSharingConsents.destination.grantedAt = '2026-01-02T00:00:00.000Z'
  expect(context.isCurrent()).toBe(false)
  await expect(openPegolottiMaintenanceTask(context)).rejects.toThrow()
})

it('allows the first authorized native preparation to advance its own coordinator revision while retaining source guards', async () => {
  ports.hasNative = false
  const context = await pegolottiMaintenanceContext(
    runtime,
    'restaurant',
    logs,
    ports.incident.id,
    () => ports.origin
  )
  expect(context.business).toBe(true)
  expect(context.isCurrent()).toBe(true)
  await expect(openPegolottiMaintenanceTask(context)).resolves.toMatchObject({
    runId: 'run_native'
  })
  ports.revision++
  expect(context.isCurrent()).toBe(false)
})
