// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type { PegolottiConnectorRequestsOverview } from '../../../../shared/pegolotti-connector-requests'
import { PegolottiConnectorRequests } from './PegolottiConnectorRequests'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

const opened = vi.hoisted(() => ({ conversation: vi.fn() }))
vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation: opened.conversation
}))
installFrenchPegolottiUi()
const previousState = useAppStore.getState()
const previousApi = Object.getOwnPropertyDescriptor(window, 'api')
afterEach(() => {
  cleanup()
  opened.conversation.mockReset()
  useAppStore.setState(previousState, true)
  if (previousApi) {
    Object.defineProperty(window, 'api', previousApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

it('keeps a failed supplier request discoverable after leaving the page and opens its saved conversation', async () => {
  const overview: PegolottiConnectorRequestsOverview = {
    profileId: 'restaurant',
    requests: [
      {
        card: {
          kind: 'connector-request',
          profileId: 'restaurant',
          name: 'Fournisseur Test',
          agent: 'waiting',
          task: { runId: 'run_connector', taskId: 'task_123456abcdef', status: 'failed' }
        },
        failure: 'Le format du connecteur a été refusé.',
        conversation: {
          sessionId: '11111111-2222-4333-8444-555555555555',
          worktreeId: 'folder:connector'
        }
      }
    ]
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pegolotti: { connectorRequests: async () => structuredClone(overview) }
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
  const view = (
    <PegolottiConnectorRequests api={api} revision={0} onSaved={() => {}} onOpenChat={() => {}} />
  )
  const first = render(view)
  await screen.findByText('Fournisseur Test')
  first.unmount()
  render(view)
  await screen.findByText('Fournisseur Test')
  fireEvent.click(await screen.findByRole('button', { name: 'Voir la conversation' }))
  await waitFor(() =>
    expect(opened.conversation).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: 'restaurant',
        sessionId: '11111111-2222-4333-8444-555555555555',
        worktreeId: 'folder:connector',
        target: { kind: 'local' }
      })
    )
  )
})
