// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type {
  PegolottiConnectorRequestTarget,
  PegolottiConnectorRequestsOverview
} from '../../../../shared/pegolotti-connector-requests'
import { PegolottiConnectorRequests } from './PegolottiConnectorRequests'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()
const previousState = useAppStore.getState()
const previousApi = Object.getOwnPropertyDescriptor(window, 'api')
afterEach(() => {
  cleanup()
  useAppStore.setState(previousState, true)
  if (previousApi) {
    Object.defineProperty(window, 'api', previousApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

it('keeps cancellation and retry in the existing supplier list without opening another request form', async () => {
  const user = userEvent.setup()
  let overview: PegolottiConnectorRequestsOverview = {
    profileId: 'restaurant',
    requests: [
      {
        card: {
          kind: 'connector-request',
          profileId: 'restaurant',
          name: 'Fournisseur Test',
          agent: 'waiting',
          task: { runId: 'run_connector', taskId: 'task_123456abcdef', status: 'pending' }
        },
        origin: 'https://supplier.example',
        portal: 'https://supplier.example/account',
        supplierId: 'connector-123456abcdef1234',
        state: 'pending',
        canCancel: true,
        canRetry: false,
        workflow: {
          taskId: 'task_123456abcdef',
          origin: 'https://supplier.example',
          dispatchId: 'ctx_123456abcdef',
          revision: 1,
          updatedAt: 0,
          hasDraft: true,
          steps: [{ phase: 'decouvrir', state: 'ready', blockedBy: [] }],
          roles: [],
          recovery: { attempts: 7, limit: 8, state: 'blocked', nextAt: 0 }
        },
        target: {
          profileId: 'restaurant',
          runId: 'run_connector',
          taskId: 'task_123456abcdef',
          dispatchId: null
        }
      }
    ]
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pegolotti: {
        connectorRequests: async () => structuredClone(overview),
        readConnectorPortalStatus: async () => 'ready',
        openConnectorPortal: async () => undefined,
        cancelConnectorRequest: async () => {
          overview = {
            ...overview,
            requests: overview.requests.map((entry) => ({
              ...entry,
              state: 'cancelled',
              canCancel: false,
              canRetry: true
            }))
          }
          return structuredClone(overview)
        },
        retryConnectorRequest: async () => {
          overview = {
            ...overview,
            requests: overview.requests.map((entry) => ({
              ...entry,
              state: 'ready',
              canCancel: true,
              canRetry: false,
              workflow: entry.workflow && { ...entry.workflow, recovery: undefined },
              card: { ...entry.card, task: { ...entry.card.task, status: 'ready' } }
            }))
          }
          return structuredClone(overview)
        }
      }
    }
  })
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    settings: createGlobalSettingsFixture()
  })
  const api = window.api.pegolotti
  if (!api) {
    throw new Error('Test API missing')
  }
  const supplier = {
    id: 'metro',
    name: 'METRO',
    description: '',
    lastSyncedAt: null,
    nextRunAt: null,
    monitoring: false,
    error: null,
    status: 'idle' as const,
    connectionStatus: 'connected' as const
  }
  render(
    <PegolottiConnectorRequests
      api={api}
      revision={0}
      suppliers={[supplier]}
      renderDetails={() => <p>Catalogue existant</p>}
      onOpenChat={() => {}}
    />
  )
  const request = await screen.findByRole('tab', { name: /Fournisseur Test/ })
  expect(screen.getByRole('tab', { name: /METRO/ })).not.toBeNull()
  await user.click(request)
  expect(screen.getByRole('region', { name: 'Création du connecteur' })).not.toBeNull()
  await user.click(await screen.findByRole('button', { name: 'Annuler' }))
  await screen.findByRole('tab', { name: /Fournisseur Test.*Annulée/ })
  expect(screen.queryByRole('region', { name: 'Création du connecteur' })).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('tab', { name: /METRO/ }))
  expect(screen.getByText('Catalogue existant')).not.toBeNull()
  await user.click(screen.getByRole('tab', { name: /Fournisseur Test/ }))
  await user.click(screen.getByRole('button', { name: 'Relancer' }))
  const restarted = await screen.findByRole('tab', { name: /Fournisseur Test.*Prête à démarrer/ })
  expect(restarted.getAttribute('aria-selected')).toBe('true')
  expect(
    within(screen.getByRole('tablist', { name: 'Choisir un fournisseur' })).getAllByRole('tab')
  ).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Annuler' })).not.toBeNull()
  expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('refreshes a late rejection without hiding the newest reinstall', async () => {
  let logsChanged = () => {}
  let overview: PegolottiConnectorRequestsOverview = {
    profileId: 'restaurant',
    requests: [
      {
        card: {
          kind: 'connector-request',
          profileId: 'restaurant',
          name: 'METRO',
          agent: 'waiting',
          task: { runId: 'run_connector', taskId: 'task_123456abcdef', status: 'completed' }
        },
        origin: 'https://supplier.example',
        portal: 'https://supplier.example/account',
        supplierId: 'metro',
        state: 'completed',
        canCancel: false,
        canRetry: false,
        observedAt: 20,
        target: {
          profileId: 'restaurant',
          runId: 'run_connector',
          taskId: 'task_123456abcdef',
          dispatchId: 'ctx_failed'
        }
      },
      {
        card: {
          kind: 'connector-request',
          profileId: 'restaurant',
          name: 'METRO',
          agent: 'waiting',
          task: { runId: 'run_old', taskId: 'task_111111abcdef', status: 'completed' }
        },
        origin: 'https://supplier.example',
        portal: 'https://supplier.example/account',
        supplierId: 'metro',
        state: 'completed',
        canCancel: false,
        canRetry: false,
        observedAt: 30,
        target: {
          profileId: 'restaurant',
          runId: 'run_old',
          taskId: 'task_111111abcdef',
          dispatchId: 'ctx_old'
        }
      }
    ]
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pegolotti: {
        connectorRequests: async () => structuredClone(overview),
        readConnectorPortalStatus: async () => 'ready',
        onLogsChange: (listener: () => void) => {
          logsChanged = listener
          return () => {
            logsChanged = () => {}
          }
        }
      }
    }
  })
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    settings: createGlobalSettingsFixture()
  })
  const api = window.api.pegolotti
  if (!api) {
    throw new Error('Test API missing')
  }
  render(
    <PegolottiConnectorRequests
      api={api}
      revision={0}
      suppliers={[
        {
          id: 'metro',
          name: 'METRO',
          description: '',
          lastSyncedAt: null,
          nextRunAt: null,
          monitoring: false,
          error: null,
          status: 'idle',
          connectionStatus: 'connected'
        }
      ]}
      renderDetails={() => <p>Catalogue existant</p>}
      onOpenChat={() => {}}
    />
  )
  await screen.findByRole('tab', { name: /METRO.*Connecté/ })
  expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull()
  overview = {
    ...overview,
    requests: overview.requests.map((entry, index) =>
      index === 0
        ? { ...entry, state: 'failed', canRetry: true, failure: 'Recette refusée.' }
        : entry
    )
  }
  await act(async () => logsChanged())
  await screen.findByRole('tab', { name: /METRO.*Échec/ })
  expect(screen.getAllByRole('tab', { name: /METRO/ })).toHaveLength(1)
  expect(screen.getByText('Catalogue existant')).not.toBeNull()
  expect(screen.getByText('Recette refusée.')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Relancer' })).not.toBeNull()
})

it('keeps a filtered retry visible and lets the user inspect or cancel while the supplier portal is still opening', async () => {
  const user = userEvent.setup()
  const retryResult = Promise.withResolvers<PegolottiConnectorRequestsOverview>()
  const portalResult = Promise.withResolvers<void>()
  let workerChanged = () => {}
  let portalOpened = false
  let overview: PegolottiConnectorRequestsOverview = {
    profileId: 'restaurant',
    requests: [
      {
        card: {
          kind: 'connector-request',
          profileId: 'restaurant',
          name: 'Fournisseur Test',
          agent: 'waiting',
          task: { runId: 'run_connector', taskId: 'task_123456abcdef', status: 'pending' }
        },
        origin: 'https://supplier.example',
        portal: 'https://supplier.example/account',
        supplierId: 'connector-123456abcdef1234',
        state: 'cancelled',
        canCancel: false,
        canRetry: true,
        target: {
          profileId: 'restaurant',
          runId: 'run_connector',
          taskId: 'task_123456abcdef',
          dispatchId: 'ctx_cancelled'
        }
      }
    ]
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      runtime: {
        onOrchestrationSessionWorkersChanged: (listener: () => void) => {
          workerChanged = listener
          return () => {}
        }
      },
      pegolotti: {
        connectorRequests: async () => structuredClone(overview),
        readConnectorPortalStatus: async () => 'ready',
        openConnectorPortal: async () => {
          portalOpened = true
          await portalResult.promise
        },
        cancelConnectorRequest: async (target: PegolottiConnectorRequestTarget) => {
          if (target.dispatchId !== 'ctx_restarted') {
            throw new Error('The previous attempt cannot cancel the restarted worker')
          }
          overview = {
            ...overview,
            requests: overview.requests.map((entry) => ({
              ...entry,
              state: 'cancelled',
              canCancel: false,
              canRetry: true
            }))
          }
          return structuredClone(overview)
        },
        retryConnectorRequest: () => {
          overview = {
            ...overview,
            requests: overview.requests.map((entry) => ({
              ...entry,
              state: 'dispatched',
              canCancel: true,
              canRetry: false,
              card: { ...entry.card, task: { ...entry.card.task, status: 'dispatched' } },
              conversation: { sessionId: 'native-conversation', worktreeId: 'folder:connectors' },
              target: { ...entry.target, dispatchId: 'ctx_restarted' }
            }))
          }
          workerChanged()
          return retryResult.promise
        }
      }
    }
  })
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    settings: createGlobalSettingsFixture()
  })
  const api = window.api.pegolotti
  if (!api) {
    throw new Error('Test API missing')
  }
  render(
    <PegolottiConnectorRequests
      api={api}
      revision={0}
      initialFilter="cancelled"
      initialRequest="task_123456abcdef"
      suppliers={[
        {
          id: 'metro',
          name: 'METRO',
          description: '',
          lastSyncedAt: null,
          nextRunAt: null,
          monitoring: false,
          error: null,
          status: 'idle',
          connectionStatus: 'connected'
        }
      ]}
      renderDetails={() => <p>Catalogue existant</p>}
      onOpenChat={() => {}}
    />
  )
  await user.click(await screen.findByRole('button', { name: 'Relancer' }))
  const restarted = await screen.findByRole('tab', { name: /Fournisseur Test.*En cours/ })
  expect(restarted.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByRole('tab', { name: /METRO/ })).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Annuler' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: 'Voir la conversation' })).toHaveProperty(
    'disabled',
    false
  )
  expect(screen.queryByText('Aucun fournisseur ne correspond aux filtres.')).toBeNull()
  retryResult.resolve(structuredClone(overview))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Annuler' })).toHaveProperty('disabled', false)
  )
  expect(portalOpened).toBe(true)
  expect(
    screen.getByRole('tab', { name: /Fournisseur Test.*En cours/ }).getAttribute('aria-selected')
  ).toBe('true')
  await user.click(screen.getByRole('button', { name: 'Annuler' }))
  await screen.findByRole('tab', { name: /Fournisseur Test.*Annulée/ })
  await act(async () => portalResult.reject(new Error('Opening was stopped after cancellation')))
  expect(
    screen.getByRole('tab', { name: /Fournisseur Test.*Annulée/ }).getAttribute('aria-selected')
  ).toBe('true')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps a completed request in the working supplier list until activation replaces its removed predecessor', async () => {
  const { PegolottiSuppliers } = await import('./PegolottiSuppliers')
  const request = {
    card: {
      kind: 'connector-request' as const,
      profileId: 'restaurant',
      name: 'Fournisseur Test',
      agent: 'waiting' as const,
      task: { runId: 'run_connector', taskId: 'task_123456abcdef', status: 'completed' as const }
    },
    origin: 'https://supplier.example',
    portal: 'https://supplier.example/account',
    supplierId: 'connector-123456abcdef1234' as const,
    state: 'completed' as const,
    activationPending: true,
    canCancel: true,
    canRetry: false,
    target: {
      profileId: 'restaurant',
      runId: 'run_connector',
      taskId: 'task_123456abcdef',
      dispatchId: 'ctx_pending'
    }
  }
  const supplier = {
    id: 'connector-123456abcdef1234' as const,
    name: 'Fournisseur Test',
    description: '',
    lastSyncedAt: null,
    nextRunAt: null,
    monitoring: false,
    error: null,
    status: 'idle' as const,
    connectorArchived: true as const
  }
  const view = render(
    <PegolottiSuppliers
      suppliers={[supplier]}
      requests={[request]}
      initialFilter="working"
      renderDetails={() => <p>Archived supplier details</p>}
      renderRequestDetails={() => <button>Follow activation</button>}
    />
  )
  expect(screen.getByRole('tab', { name: /Fournisseur Test/ })).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Follow activation' })).not.toBeNull()
  expect(screen.queryByText('Archived supplier details')).toBeNull()
  view.rerender(
    <PegolottiSuppliers
      suppliers={[supplier]}
      requests={[{ ...request, activationPending: undefined, canCancel: false }]}
      initialFilter="working"
      renderDetails={() => <p>Archived supplier details</p>}
      renderRequestDetails={() => <button>Follow activation</button>}
    />
  )
  expect(screen.queryByRole('tab', { name: /Fournisseur Test/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Follow activation' })).toBeNull()
})
