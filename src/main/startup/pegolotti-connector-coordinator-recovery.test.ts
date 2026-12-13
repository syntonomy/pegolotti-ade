import { expect, it, vi } from 'vitest'
import type { followConnectorWorkflowRecovery } from '../pegolotti/connector-workflow-recovery'
import { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { recoveryFixture } from '../pegolotti/connector-workflow-recovery.test-fixture'
import { recoveryManifest } from '../pegolotti/connector-cart-workflow-recovery.test-fixture'
import { pegolottiConnectorIdForOrigin } from '../pegolotti/connector-activation-record'
import { startConnectorWorkflowRecovery } from './pegolotti-connector-workflow-recovery'

const native = vi.hoisted(() => ({
  follow: vi.fn<typeof followConnectorWorkflowRecovery>(),
  store: vi.fn(),
  directory: vi.fn(),
  coordinators: vi.fn(),
  sharing: vi.fn(),
  service: vi.fn(),
  runtime: vi.fn(),
  state: {
    get runtime() {
      return native.runtime()
    },
    store: { getSettings: () => ({}) },
    activeOrcaProfile: { profile: { id: 'restaurant' } }
  }
}))
vi.mock('electron', () => ({ app: { getVersion: () => 'test' } }))
vi.mock('./main-process-state', () => ({ mainProcessState: native.state }))
vi.mock(import('../pegolotti/connector-workflow-recovery'), async (original) => ({
  ...(await original()),
  followConnectorWorkflowRecovery: native.follow
}))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: native.store,
  pegolottiConnectorDirectoryForProfile: native.directory,
  readPegolottiConnectorCoordinators: native.coordinators
}))
vi.mock('../pegolotti/connector-ai-sharing', () => ({
  readPegolottiConnectorSharingRequirement: native.sharing
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: native.service
}))
vi.mock(import('../pegolotti/connector-workflow-coordinator-recovery'), () => ({
  resumeInterruptedConnectorCoordinator: async ({ assertCurrent }) => {
    assertCurrent()
    return true
  }
}))

it('keeps startup coordinator continuation bound to the current consent, account, replacement and profile', async () => {
  const fixture = await recoveryFixture(true)
  try {
    const { coordinator, directory, started } = fixture
    const { runtime } = fixture.ports
    native.runtime.mockReturnValue(runtime)
    native.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
    const active = {
      id: pegolottiConnectorIdForOrigin(recoveryManifest.origin),
      dispatchId: 'ctx_222222222222',
      commit: 'a'.repeat(40),
      manifest: recoveryManifest,
      verifiedAccountKey: 'account-one'
    }
    native.store.mockReturnValue({ activeDelivery: async () => active })
    native.directory.mockReturnValue(directory)
    native.coordinators.mockResolvedValue([coordinator])
    native.sharing.mockResolvedValue(null)
    let accountMatches = true
    native.service.mockReturnValue({
      hasConnectedSupplierAccount: async () => accountMatches
    })
    const logs = new PegolottiLogStore(directory, 'test')
    startConnectorWorkflowRecovery(runtime, 'restaurant', logs, () => true)
    const resume = native.follow.mock.lastCall![0].resumeCoordinator!
    const current = () => {}
    expect(await resume(coordinator, started.dispatch.id, current)).toBe(true)

    native.sharing.mockResolvedValue({ profileId: 'restaurant' })
    expect(await resume(coordinator, started.dispatch.id, current)).toBe(false)
    native.sharing.mockResolvedValue(null)
    accountMatches = false
    expect(await resume(coordinator, started.dispatch.id, current)).toBe(false)
    accountMatches = true
    active.dispatchId = 'ctx_333333333333'
    expect(await resume(coordinator, started.dispatch.id, current)).toBe(false)
    active.dispatchId = 'ctx_222222222222'
    native.state.activeOrcaProfile = { profile: { id: 'another-profile' } }
    expect(await resume(coordinator, started.dispatch.id, current)).toBe(false)
    native.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
    native.sharing.mockImplementationOnce(async () => {
      const task = fixture.db.getTask(fixture.task.id)!
      fixture.db.updateTaskSpec(
        task.id,
        task.spec.replace('ctx_222222222222', 'ctx_333333333333'),
        {
          runId: coordinator.runId,
          spec: task.spec
        }
      )
      return null
    })
    await expect(resume(coordinator, started.dispatch.id, current)).rejects.toThrow(
      'connector-coordinator-recovery-changed'
    )
  } finally {
    await fixture.dispose()
  }
})
