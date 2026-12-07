// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type { PegolottiConnectorRequestsOverview } from '../../../../shared/pegolotti-connector-requests'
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
  await user.click(await screen.findByRole('button', { name: 'Annuler' }))
  await screen.findByRole('tab', { name: /Fournisseur Test.*Annulée/ })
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

it('keeps the newest reinstall visible when an older request settles later', async () => {
  const overview: PegolottiConnectorRequestsOverview = {
    profileId: 'restaurant',
    requests: [
      {
        card: {
          kind: 'connector-request',
          profileId: 'restaurant',
          name: 'METRO',
          agent: 'waiting',
          task: { runId: 'run_connector', taskId: 'task_123456abcdef', status: 'failed' }
        },
        origin: 'https://supplier.example',
        portal: 'https://supplier.example/account',
        supplierId: 'metro',
        state: 'failed',
        canCancel: false,
        canRetry: true,
        observedAt: 20,
        failure: 'Recette refusée.',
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
        readConnectorPortalStatus: async () => 'ready'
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
  await screen.findByRole('tab', { name: /METRO.*Échec/ })
  expect(screen.getAllByRole('tab', { name: /METRO/ })).toHaveLength(1)
  expect(screen.getByText('Catalogue existant')).not.toBeNull()
  expect(screen.getByText('Recette refusée.')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Relancer' })).not.toBeNull()
})
