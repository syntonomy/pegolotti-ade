// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiPromotionRunCard } from '../../../../../shared/pegolotti-promotion-run-card'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiPromotionRunCard } from './NativeChatPegolottiPromotionRunCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const { listAutomationsForTarget } = vi.hoisted(() => ({ listAutomationsForTarget: vi.fn() }))
vi.mock('@/components/automations/hosts/automation-host-client', () => ({
  listAutomationsForTarget
}))

const result = {
  kind: 'promotion-run',
  profileId: 'profile-restaurant',
  supplierId: 'bullays',
  supplierName: 'Bullay’s',
  automationId: 'promotions-schedule',
  runId: 'promotions-monday',
  scheduledAt: '2026-11-02T06:05:00Z',
  nativeStatus: 'completed',
  receipt: null
} satisfies PegolottiPromotionRunCard
const promotionsSchedule = {
  id: result.automationId,
  executionTargetType: 'local',
  action: { kind: 'supplier-collection', supplierId: 'bullays', scope: 'promotions' }
}
const owner = {
  target: { kind: 'local' },
  sessionId: 'session-watch',
  worktreeId: 'workspace-watch'
} as const
const { activeOrcaProfileId, orcaProfileSwitching, pendingAutomationRunNavigation } =
  useAppStore.getState()

afterEach(() => {
  cleanup()
  useAppStore.setState({
    activeOrcaProfileId,
    orcaProfileSwitching,
    pendingAutomationRunNavigation
  })
  listAutomationsForTarget.mockReset()
  vi.unstubAllGlobals()
})

function renderRunCard(): void {
  useAppStore.setState({
    activeOrcaProfileId: result.profileId,
    orcaProfileSwitching: false,
    pendingAutomationRunNavigation: null
  })
  vi.stubGlobal('api', { pegolotti: {} })
  render(
    <NativeChatVisualOwnerContext.Provider value={owner}>
      <NativeChatPegolottiPromotionRunCard result={result} />
    </NativeChatVisualOwnerContext.Provider>
  )
}

it('opens the native detail for the exact promotion run reported in the conversation', async () => {
  listAutomationsForTarget.mockResolvedValue([
    { ...promotionsSchedule, id: 'another-schedule' },
    promotionsSchedule
  ])
  renderRunCard()
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() =>
    expect(useAppStore.getState().pendingAutomationRunNavigation).toMatchObject({
      automationId: 'promotions-schedule',
      runId: 'promotions-monday'
    })
  )
})

it('discards the native navigation when the user changes profile while resolving the automation', async () => {
  const lookup = Promise.withResolvers<(typeof promotionsSchedule)[]>()
  listAutomationsForTarget.mockReturnValue(lookup.promise)
  renderRunCard()
  fireEvent.click(screen.getByRole('button'))
  await act(async () => {
    useAppStore.setState({ activeOrcaProfileId: 'another-restaurant' })
    lookup.resolve([promotionsSchedule])
  })
  expect(screen.queryByRole('button')).toBeNull()
  expect(useAppStore.getState().pendingAutomationRunNavigation).toBeNull()
})
