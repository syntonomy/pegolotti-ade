import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ActiveConnectorDelivery } from './connector-activation-record'
import { connectorDeliveryTermSentences } from './connector-delivery-terms-evidence'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'

const db = new OrchestrationDb(':memory:')
vi.mock('./incident-orchestration', () => ({
  queuePegolottiMaintenanceTask: async (
    _runtime: unknown,
    coordinator: { runId: string },
    request: { id: string; spec: string }
  ) => {
    const task = db.createTask({ id: request.id, runId: coordinator.runId, spec: request.spec })
    return { runId: task.run_id, taskId: task.id, status: task.status }
  }
}))
vi.mock('./connector-onboarding-worker', () => ({
  CONNECTOR_PORTAL_TOOL_NAME: 'observer_portail_fournisseur',
  startConnectorTask: async () => ({ agent: 'started' })
}))

it('queues one delivery-terms catch-up for a connector whose home page publishes them', async () => {
  const { catchUpConnectorDeliveryTerms } = await import('./connector-delivery-terms-catch-up')
  const { readPegolottiConnectorTaskRequest } = await import('./connector-task-request')
  const runId = db.createRun({
    objective: 'Création des connecteurs Pegolotti',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: createOrcaSessionId(() => '9247dfc7-aa9f-45bc-9cbd-01cb08a41d93')
  }).id
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The catch-up reads only these delivery fields.
  const delivery = {
    id: 'connector-97850c1158aeaedb',
    dispatchId: 'ctx_222222222222',
    commit: 'abc',
    manifest: {
      version: 1,
      name: 'Grossiste Alpha',
      origin: 'https://grossiste.example.com',
      routes: {}
    }
  } as unknown as ActiveConnectorDelivery
  const pages: Record<string, { text: string; links: { path: string; label: string }[] }> = {
    '/': {
      text: 'Bienvenue. Franco 150 € HT, livraison le mardi.',
      links: [{ path: '/panier', label: 'Panier' }]
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The catch-up reads only the orchestration database.
  const runtime = { getOrchestrationDb: () => db } as unknown as OrcaRuntimeService
  const sweep = () =>
    catchUpConnectorDeliveryTerms({
      runtime,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The catch-up reads only the run and its connector mode.
      coordinator: { runId, connectorMode: 'native' } as PegolottiMaintenanceCoordinator,
      store: { activated: async () => [delivery], activeDelivery: async () => delivery },
      connected: async () => true,
      readPages: () => ({
        read: async (path) => ({
          deliveryTerms: connectorDeliveryTermSentences(pages[path]!.text).length > 0,
          links: pages[path]!.links
        }),
        close: () => {}
      }),
      build: 'test',
      isCurrent: () => true
    })

  await sweep()
  await sweep()

  const tasks = db.listTasks()
  expect(tasks).toHaveLength(1)
  expect(tasks[0]!.spec).toContain('Pages où ADE a relevé des conditions de livraison : /')
  expect(tasks[0]!.spec).not.toContain('Demande explicite du restaurateur')
  expect(
    readPegolottiConnectorTaskRequest({ getOrchestrationDb: () => db }, tasks[0]!.id)?.repair
  ).toMatchObject({
    supplierId: 'connector-97850c1158aeaedb',
    replacesDispatchId: 'ctx_222222222222',
    operation: 'agent',
    scope: 'delivery-terms'
  })
})

it('still queues one catch-up when no page was recognised as publishing delivery terms', async () => {
  const { catchUpConnectorDeliveryTerms } = await import('./connector-delivery-terms-catch-up')
  const runId = db.createRun({
    objective: 'Création des connecteurs Pegolotti',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: createOrcaSessionId(() => '5b1f3c7e-6f0a-4d8e-9c2b-7a4e1d3f8b60')
  }).id
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The catch-up reads only these delivery fields.
  const delivery = {
    id: 'connector-1d2c3b4a5f6e7d8c',
    dispatchId: 'ctx_333333333333',
    commit: 'def',
    manifest: {
      version: 1,
      name: 'Primeurs Beta',
      origin: 'https://primeurs.example.com',
      routes: {}
    }
  } as unknown as ActiveConnectorDelivery
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The catch-up reads only the orchestration database.
  const runtime = { getOrchestrationDb: () => db } as unknown as OrcaRuntimeService
  const sweep = () =>
    catchUpConnectorDeliveryTerms({
      runtime,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The catch-up reads only the run and its connector mode.
      coordinator: { runId, connectorMode: 'native' } as PegolottiMaintenanceCoordinator,
      store: { activated: async () => [delivery], activeDelivery: async () => delivery },
      connected: async () => true,
      readPages: () => ({
        read: async () => ({ deliveryTerms: false, links: [] }),
        close: () => {}
      }),
      build: 'test',
      isCurrent: () => true
    })

  await sweep()
  await sweep()

  expect(db.listTasks().filter((task) => task.run_id === runId)).toHaveLength(1)
})
