import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type {
  PegolottiAiSharingConsent,
  PegolottiAiSharingScope
} from '../../shared/pegolotti-ai-sharing'
import type { AgentSessionSharingContext } from '../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import type { PegolottiAiDestinationRequest } from '../pegolotti/ai-sharing-destination'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createWorkerMaintenanceFixture } from '../persistence/loading-store/profile-writing/profile-state-maintenance-fixture'
import { switchPegolottiCodexAccount } from './pegolotti-codex-account-switch'

const fixture = vi.hoisted(() => {
  const state: { activeOrcaProfile: { profile: { id: string } }; store: Store | null } = {
    activeOrcaProfile: { profile: { id: 'restaurant-profile' } },
    store: null
  }
  return { state, wake: vi.fn<(trigger: string) => void>() }
})

vi.mock('./main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('./pegolotti-agent-queue-recovery-schedule', () => ({
  wakePegolottiAgentQueueRecovery: fixture.wake
}))
vi.mock('../pegolotti/connector-ai-sharing', () => ({
  preparePegolottiConnectorSharingScope: async (_runtime: unknown, profileId: string) => ({
    profileId,
    agent: 'codex',
    workspaceId: 'connector-workspace'
  })
}))
vi.mock('../pegolotti/ai-sharing-destination', () => ({
  resolvePegolottiAiDestination: async (input: PegolottiAiDestinationRequest) => {
    const home = input.accountHome && 'path' in input.accountHome ? input.accountHome.path : null
    if (input.launchDirectory !== '/workspaces/connector-workspace') {
      return null
    }
    return home === '/homes/gateway'
      ? {
          providerName: 'Restaurant gateway',
          endpoint: 'https://gateway.example/v1',
          destinationKey: 'codex:gateway'
        }
      : { providerName: 'OpenAI', endpoint: 'https://api.openai.com/v1', destinationKey: home }
  }
}))

const allowed: PegolottiAiSharingConsent = {
  disclosureVersion: 1,
  grantedAt: '2026-12-01T09:00:00.000Z'
}

async function switchFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'pegolotti-account-switch-'))
  const { store } = await createWorkerMaintenanceFixture({
    directory,
    profileId: 'restaurant-profile',
    pegolottiDesktop: true
  })
  store.updateSettings({
    pegolottiAiSharingConsents: { '/homes/first': allowed },
    pegolottiAccessSetup: {
      disclosureVersion: 1,
      destinationKey: '/homes/first',
      completedAt: '2026-12-01T09:00:00.000Z'
    }
  })
  fixture.state.store = store
  fixture.wake.mockClear()
  let home = '/homes/first'
  // Only a scope naming the workspace resolves a launch directory, as the runtime does.
  const pegolottiAiSharingContext = async (
    scope: PegolottiAiSharingScope
  ): Promise<AgentSessionSharingContext> =>
    scope.workspaceId
      ? {
          agent: 'codex',
          launchDirectory: `/workspaces/${scope.workspaceId}`,
          accountHome: { variable: 'CODEX_HOME', path: home },
          launchEnv: {}
        }
      : { agent: 'codex' }
  const runtime = {
    pegolottiAiSharingContext,
    listFolderWorkspaces: vi.fn<OrcaRuntimeService['listFolderWorkspaces']>(),
    listProjectGroups: vi.fn<OrcaRuntimeService['listProjectGroups']>(),
    createProjectGroup: vi.fn<OrcaRuntimeService['createProjectGroup']>(),
    createFolderWorkspace: vi.fn<OrcaRuntimeService['createFolderWorkspace']>()
  }
  const signIn = (nextHome: string) =>
    switchPegolottiCodexAccount(store, runtime, undefined, async () => {
      home = nextHome
      return 'signed-in'
    })
  return { store, signIn }
}

it('carries the permission and finished setup to a new account on the same provider', async () => {
  const { store, signIn } = await switchFixture()

  await expect(signIn('/homes/second')).resolves.toBe('signed-in')

  const settings = store.getSettings()
  expect(settings.pegolottiAiSharingConsents?.['/homes/second']).toMatchObject({
    disclosureVersion: 1
  })
  expect(settings.pegolottiAccessSetup?.destinationKey).toBe('/homes/second')
  expect(fixture.wake.mock.calls).toEqual([['sharing']])
})

it('reopens setup when the new account sends to another provider', async () => {
  const { store, signIn } = await switchFixture()

  await signIn('/homes/gateway')

  const settings = store.getSettings()
  expect(settings.pegolottiAiSharingConsents?.['codex:gateway']).toBeUndefined()
  expect(settings.pegolottiAccessSetup?.destinationKey).toBe('/homes/first')
  expect(fixture.wake).not.toHaveBeenCalled()
})
