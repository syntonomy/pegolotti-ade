// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useBotLinkItemTarget } from '@/lib/agent-session/open/bot-link-item-target'
import { useAppStore } from '@/store'
import { createOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import type { PegolottiInvoiceDelegationChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiDelegationCard } from './NativeChatPegolottiDelegationCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const { openPegolottiConversation } = vi.hoisted(() => ({ openPegolottiConversation: vi.fn() }))
vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation
}))

const owner = {
  target: { kind: 'local' },
  sessionId: 'e68ac866-a5c1-47fa-86b0-b34ed7d43f8d',
  worktreeId: 'folder:principal'
} as const
const result = {
  kind: 'invoice-delegation',
  profileId: 'restaurant',
  supplierId: 'metro',
  runId: 'run-1',
  taskId: 'task-2',
  taskStatus: 'dispatched',
  dispatchId: 'dispatch-2',
  dispatchStatus: 'dispatched',
  recipientSessionId: createOrcaSessionId(() => '25d15038-a4f7-4cde-9816-a313b4dc4e7c')
} satisfies PegolottiInvoiceDelegationChatResult
const destination = {
  sessionId: result.recipientSessionId,
  itemId: 'orca:second-delivery',
  worktreeId: 'folder:invoice-agent'
}
const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  openPegolottiConversation.mockReset()
  useAppStore.setState({ activeOrcaProfileId, orcaProfileSwitching })
  useBotLinkItemTarget.setState({ target: null, prompt: null })
})

function renderCard(
  invoiceDelegationLink: ReturnType<typeof vi.fn>,
  nativeDelegationStatus?: ReturnType<typeof vi.fn>
): void {
  useAppStore.setState({ activeOrcaProfileId: result.profileId, orcaProfileSwitching: false })
  vi.stubGlobal('api', { pegolotti: { invoiceDelegationLink, nativeDelegationStatus } })
  render(
    <NativeChatVisualOwnerContext.Provider value={owner}>
      <NativeChatPegolottiDelegationCard result={result} />
    </NativeChatVisualOwnerContext.Provider>
  )
}

it('jumps to the attested message in the native recipient conversation', async () => {
  const lookup = vi.fn().mockResolvedValue(destination)
  openPegolottiConversation.mockImplementation(async ({ onOpened }) => onOpened?.())
  renderCard(lookup)
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la tâche' }))
  await waitFor(() =>
    expect(useBotLinkItemTarget.getState().target).toEqual({
      sessionId: '25d15038-a4f7-4cde-9816-a313b4dc4e7c',
      itemId: 'orca:second-delivery'
    })
  )
  expect(lookup).toHaveBeenCalledWith({
    profileId: 'restaurant',
    runId: 'run-1',
    taskId: 'task-2',
    dispatchId: 'dispatch-2',
    senderSessionId: 'e68ac866-a5c1-47fa-86b0-b34ed7d43f8d'
  })
  expect(openPegolottiConversation).toHaveBeenCalledWith(
    expect.objectContaining({
      worktreeId: 'folder:invoice-agent',
      target: { kind: 'local' }
    })
  )
})

it('does not open the recipient after a profile switch during receipt lookup', async () => {
  const pending = Promise.withResolvers<typeof destination>()
  renderCard(vi.fn().mockReturnValue(pending.promise))
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la tâche' }))
  await act(async () => {
    useAppStore.setState({ activeOrcaProfileId: 'another-restaurant' })
    pending.resolve(destination)
  })
  expect(openPegolottiConversation).not.toHaveBeenCalled()
  expect(useBotLinkItemTarget.getState().target).toBeNull()
})

it('shows the completed native task report in the source conversation', async () => {
  const nativeDelegationStatus = vi.fn().mockResolvedValue({
    taskStatus: 'completed',
    dispatchStatus: 'completed',
    worktreeId: destination.worktreeId,
    result: 'Le lot de factures METRO est disponible.'
  })
  renderCard(vi.fn(), nativeDelegationStatus)
  expect(await screen.findByText('Le lot de factures METRO est disponible.')).toBeTruthy()
  expect(nativeDelegationStatus).toHaveBeenCalledWith(
    expect.objectContaining({
      dispatchId: 'dispatch-2',
      taskId: 'task-2',
      recipientSessionId: destination.sessionId
    })
  )
})
