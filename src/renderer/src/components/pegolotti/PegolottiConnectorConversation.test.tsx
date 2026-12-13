// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import type { PegolottiConnectorRequestOverview } from '../../../../shared/pegolotti-connector-requests'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { PegolottiConnectorRequests } from './PegolottiConnectorRequests'
import { PegolottiSupplierCard } from './PegolottiSupplierCard'

vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation: vi.fn(async () => true)
}))

const previousState = useAppStore.getState()
const previousApi = Object.getOwnPropertyDescriptor(window, 'api')
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState(previousState, true)
  if (previousApi) {
    Object.defineProperty(window, 'api', previousApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

it('reopens the completed supplier connector from its sheet with the matching conversation', async () => {
  const completed: PegolottiConnectorRequestOverview = {
    card: {
      kind: 'connector-request',
      profileId: 'restaurant',
      name: 'Fournisseur Test',
      agent: 'waiting',
      task: { runId: 'run_connector', taskId: 'task_completed', status: 'completed' }
    },
    origin: 'https://supplier.example',
    portal: 'https://supplier.example/account',
    supplierId: 'connector-123456abcdef1234',
    conversation: { sessionId: 'completed-current', worktreeId: 'folder:connectors' },
    state: 'completed',
    canCancel: false,
    canRetry: false,
    target: {
      profileId: 'restaurant',
      runId: 'run_connector',
      taskId: 'task_completed',
      dispatchId: 'ctx_completed'
    }
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pegolotti: {
        connectorRequests: async () => ({
          profileId: 'restaurant',
          requests: [
            {
              ...completed,
              card: { ...completed.card, profileId: 'another-profile' },
              conversation: { sessionId: 'another-profile', worktreeId: 'folder:other' }
            },
            { ...completed, conversation: undefined },
            {
              ...completed,
              origin: 'https://another-supplier.example',
              conversation: { sessionId: 'another-origin', worktreeId: 'folder:other' }
            },
            {
              ...completed,
              state: 'cancelled',
              conversation: { sessionId: 'cancelled', worktreeId: 'folder:connectors' }
            },
            completed,
            {
              ...completed,
              conversation: { sessionId: 'older-completed', worktreeId: 'folder:connectors' }
            }
          ]
        })
      }
    }
  })
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    settings: createGlobalSettingsFixture()
  })
  const api = window.api.pegolotti!
  render(
    <PegolottiConnectorRequests
      api={api}
      revision={0}
      suppliers={[
        {
          id: 'connector-123456abcdef1234',
          name: 'Fournisseur Test',
          description: '',
          lastSyncedAt: null,
          nextRunAt: null,
          monitoring: false,
          error: null,
          status: 'done',
          connectionStatus: 'connected'
        }
      ]}
      renderDetails={(supplier, _request, onOpenConnectorConversation) => {
        return (
          <PegolottiSupplierCard
            supplier={supplier}
            metroBackfill={null}
            pending={undefined}
            onConnect={() => {}}
            onCheckConnection={() => {}}
            onSync={() => {}}
            onOpenConnectorConversation={onOpenConnectorConversation}
          />
        )
      }}
      onOpenChat={() => {}}
    />
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Connector conversation' }))
  expect(openPegolottiConversation).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId: 'completed-current',
      worktreeId: 'folder:connectors',
      profileId: 'restaurant',
      target: { kind: 'local' }
    })
  )
})
