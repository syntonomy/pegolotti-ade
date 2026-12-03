import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Store } from '../store'
import type { AgentSessionSharingContext } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import { StructuredAgentSessionSharingGuard } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import type {
  PegolottiAiSharingDecision,
  PegolottiAiSharingStatus
} from '../../../../shared/pegolotti-ai-sharing'
import { createWorkerMaintenanceFixture } from '../profile-writing/profile-state-maintenance-fixture'
import { createPegolottiAiSharingPolicy } from '../../../pegolotti/ai-sharing-authorization'
import { registerPegolottiAiSharingIpc } from '../../../startup/pegolotti-ai-sharing-ipc'

const fixture = vi.hoisted(() => {
  const sender = { mainFrame: {} }
  const context: AgentSessionSharingContext = { agent: 'codex' }
  const state: {
    mainWindow: { webContents: typeof sender }
    activeOrcaProfile: { profile: { id: string } }
    store: Store | null
    runtime: { pegolottiAiSharingContext: () => Promise<AgentSessionSharingContext> }
  } = {
    mainWindow: { webContents: sender },
    activeOrcaProfile: { profile: { id: 'restaurant-profile' } },
    store: null,
    runtime: { pegolottiAiSharingContext: async () => context }
  }
  return {
    sender,
    state,
    handlers: new Map<
      string,
      (
        event: { sender: typeof sender; senderFrame: object },
        decision: PegolottiAiSharingDecision
      ) => Promise<PegolottiAiSharingStatus>
    >()
  }
})

vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: never) => fixture.handlers.set(name, handler)
  }
}))
vi.mock('../../../startup/main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('../../../pegolotti/ai-sharing-destination', () => ({
  resolvePegolottiAiDestination: async () => ({
    providerName: 'Connected provider',
    endpoint: 'https://provider.example',
    destinationKey: 'destination-one'
  })
}))

async function ipcFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'pegolotti-consent-store-'))
  const { store } = await createWorkerMaintenanceFixture({
    directory,
    profileId: 'restaurant-profile',
    pegolottiDesktop: true
  })
  fixture.state.store = store
  fixture.state.runtime.pegolottiAiSharingContext = async () => ({ agent: 'codex' })
  registerPegolottiAiSharingIpc()
  const setDecision = fixture.handlers.get('pegolotti:aiSharing:set')
  if (!setDecision) {
    throw new Error('AI sharing IPC was not registered')
  }
  const event = { sender: fixture.sender, senderFrame: fixture.sender.mainFrame }
  const decision = {
    profileId: 'restaurant-profile',
    agent: 'codex',
    destinationKey: 'destination-one',
    allowed: true
  }
  const readStatus = fixture.handlers.get('pegolotti:aiSharing:read')
  if (!readStatus) {
    throw new Error('AI sharing read IPC was not registered')
  }
  return { store, setDecision, readStatus, event, decision }
}

it('aborts an autonomous provider immediately when the owned IPC withdraws real persisted consent', async () => {
  const { store, setDecision, event, decision } = await ipcFixture()
  await setDecision(event, decision)
  const policy = createPegolottiAiSharingPolicy({
    isRequired: () => store.isPegolottiDesktopProfile(),
    profileId: () => 'restaurant-profile',
    getSettings: () => store.getSettings(),
    subscribe: (changed) => store.onSettingsChanged(changed)
  })
  const guard = new StructuredAgentSessionSharingGuard(
    policy,
    async () => true,
    () => {}
  )
  const lease = await guard.acquire({ agent: 'codex', sessionId: 'autonomous-turn' })
  const discovery = Promise.withResolvers<AgentSessionSharingContext>()
  fixture.state.runtime.pegolottiAiSharingContext = () => discovery.promise
  const withdrawing = setDecision(event, { ...decision, allowed: false })
  try {
    expect(lease.signal.aborted).toBe(true)
  } finally {
    discovery.resolve({ agent: 'codex' })
    guard.stop()
  }
  await expect(withdrawing).resolves.toMatchObject({ allowed: false })
})

it('keeps sharing refused when an older pending consent finishes after its withdrawal', async () => {
  const { setDecision, readStatus, event, decision } = await ipcFixture()
  const discovery = Promise.withResolvers<AgentSessionSharingContext>()
  let first = true
  fixture.state.runtime.pegolottiAiSharingContext = () => {
    if (first) {
      first = false
      return discovery.promise
    }
    return Promise.resolve({ agent: 'codex' })
  }
  const oldConsent = setDecision(event, decision)
  const superseded = expect(oldConsent).rejects.toThrow('pegolotti_ai_sharing_decision_superseded')
  try {
    await expect(setDecision(event, { ...decision, allowed: false })).resolves.toMatchObject({
      allowed: false
    })
  } finally {
    discovery.resolve({ agent: 'codex' })
  }
  await superseded
  await expect(readStatus(event, decision)).resolves.toMatchObject({ allowed: false })
})
