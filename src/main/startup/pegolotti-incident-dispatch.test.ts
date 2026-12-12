import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'

const ports = vi.hoisted(() => ({
  state: { runtime: {}, activeOrcaProfile: { profile: { id: 'restaurant' } } },
  requestRepair: vi.fn(async (..._args: unknown[]) => ({ task: { taskId: 'task_123456abcdef' } }))
}))
vi.mock('./main-process-state', () => ({ mainProcessState: ports.state }))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorDirectoryForProfile: () => '/fixture/profile',
  pegolottiConnectorStoreForProfile: () => ({}),
  refreshPegolottiConnectorActivation: () => {}
}))
vi.mock('./pegolotti-profile-service', () => ({ getPegolottiServiceForProfile: () => ({}) }))
vi.mock('../pegolotti/database-worker/connector-storage-client', () => ({
  connectorStorageRevision: () => 1,
  readPegolottiConnectorCoordinator: async () => null
}))
vi.mock('../pegolotti/connector-authoring-coordinator', () => ({
  preparePegolottiConnectorCoordinator: async () => null
}))
vi.mock('../pegolotti/incident-orchestration', () => ({
  openPegolottiIncidentTask: async () => {},
  readPegolottiIncidentTask: () => null
}))
vi.mock('../pegolotti/connector-onboarding', () => ({
  readPegolottiConnectorRepairTask: () => null,
  requestPegolottiConnectorRepair: ports.requestRepair
}))
vi.mock('./pegolotti-connector-incident-context', () => ({
  pegolottiConnectorIncidentContext: async () => ({
    coordinator: {},
    isCurrent: () => true,
    assertCurrent: () => {}
  })
}))

afterEach(() => {
  vi.useRealTimers()
})

it('resumes a connector incident logged minutes before the app restarted', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-12T10:00:00.000Z'))
  const { resumePegolottiIncidentTasks } = await import('./pegolotti-incident-dispatch')
  const incident = {
    id: '01234567-89ab-4def-8123-456789abcdef',
    code: 'incompatible-response',
    operation: 'collection',
    supplierId: 'connector-0123456789abcdef',
    category: 'incident',
    httpStatus: null,
    lastAt: '2026-12-12T09:55:00.000Z'
  }
  const drained = Promise.withResolvers<void>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The dispatch only reads these journal entries in this scenario.
  const logs = {
    coordinatorRevision: 0,
    connectorDocumentIncidents: async () => [],
    automaticIncidents: async (since: string) => (incident.lastAt >= since ? [incident] : []),
    maintenance: async () => {
      drained.resolve()
      return { coordinator: null, automaticSince: null }
    }
  } as unknown as PegolottiLogStore

  resumePegolottiIncidentTasks('restaurant', logs)
  await drained.promise

  expect(ports.requestRepair).toHaveBeenCalledOnce()
  expect(ports.requestRepair.mock.calls[0]).toContain(incident)
})
