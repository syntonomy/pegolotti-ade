import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { StructuredAgentSessionAdapterRouter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import { claudeAndCodexAgents } from '../../../native-chat/agent-session-wire/providers/testing/structured-agent-session-adapter-router.test-fixture'
import type { StructuredAgentSessionAdapter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { createPegolottiAiSharingPolicy } from '../../../pegolotti/ai-sharing-authorization'
import { withRuntimePegolottiAiSharingContext } from './runtime-pegolotti-ai-sharing'

vi.mock('../../../pegolotti/ai-sharing-destination', () => ({
  resolvePegolottiAiDestination: async (input: {
    accountHome?: { path?: string }
    launchDirectory?: string
  }) =>
    input.launchDirectory === '/restaurant'
      ? {
          providerName: 'OpenAI',
          endpoint: 'https://chatgpt.com',
          destinationKey:
            input.accountHome?.path === '/accounts/selected' ? 'reviewed-account' : 'other-account'
        }
      : null
}))

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function conversation() {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-consented-account-'))
  directories.push(directory)
  const delivered = join(directory, 'provider-input.txt')
  const record = agentSessionRecordFixture({
    sessionId: 'restaurant-chat',
    provider: 'codex',
    accountHome: { variable: 'CODEX_HOME', path: '/accounts/before-sign-in' }
  })
  let selectedHome = '/accounts/selected'
  const policy = createPegolottiAiSharingPolicy({
    isRequired: () => true,
    profileId: () => 'restaurant-profile',
    getSettings: () => ({
      pegolottiAiSharingConsents: {
        'reviewed-account': { disclosureVersion: 1, grantedAt: '2026-12-03T10:00:00.000Z' }
      }
    }),
    subscribe: () => () => {}
  })
  if (!policy) {
    throw new Error('The publication profile requires explicit sharing permission')
  }
  const adapter: StructuredAgentSessionAdapter = {
    supportsLocation: () => true,
    acquire: async () => ({
      acquisitionGeneration: 'provider-child',
      process: { hostId: 'local', pid: 123, processStartTimeMs: 1, spawnToken: 'owned-provider' }
    }),
    open: async () => ({ reportedOptions: {} }),
    readAiSharingDestination: async () => ({
      providerName: 'OpenAI',
      endpoint: 'https://chatgpt.com',
      destinationKey: selectedHome === '/accounts/selected' ? 'reviewed-account' : 'other-account'
    }),
    dispatch: async (input) => {
      await input.beforeDispatch?.()
      input.signal?.throwIfAborted()
      const text = input.body.blocks
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n')
      await writeFile(delivered, text)
      return { state: 'admitted' }
    },
    answerPrompt: async (input) => input.commit(),
    setOption: async () => {},
    cancelTurn: async () => ({ cancelled: true }),
    releaseAcquisition: async () => true,
    closeSession: async () => true
  }
  const router = new StructuredAgentSessionAdapterRouter(
    claudeAndCodexAgents(adapter),
    async () => {},
    withRuntimePegolottiAiSharingContext(policy, {
      readRecord: () => record,
      resolveLaunchAccountHome: async () => ({ variable: 'CODEX_HOME', path: selectedHome }),
      resolveLaunchArgs: () => [],
      resolveEnvironment: async () => ({}),
      resolveWorkspacePath: async () => '/restaurant'
    })
  )
  const acquire = () =>
    router.acquire({
      identity: {
        sessionId: record.sessionId,
        workspaceId: record.location.workspaceId,
        hostId: 'local',
        agent: 'codex',
        providerHandle: null
      },
      fence: 1,
      spawnToken: 'owned-provider',
      launch: {
        location: record.location,
        accountHome: record.accountHome,
        launchDirectory: record.launchDirectory
      }
    })
  const send = () =>
    router.dispatch({
      sessionId: record.sessionId,
      clientMessageId: 'stock-question',
      fence: 1,
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Fictional restaurant stock: 12 kg of carrots' }]
      }
    })
  return {
    router,
    delivered,
    acquire,
    send,
    selectAnother: () => {
      selectedHome = '/accounts/another'
    }
  }
}

it('delivers with the reviewed account and workspace when the conversation has no pinned directory', async () => {
  const current = await conversation()
  try {
    await current.acquire()
    await current.send()
    expect(await readFile(current.delivered, 'utf8')).toBe(
      'Fictional restaurant stock: 12 kg of carrots'
    )
  } finally {
    await current.router.closeAll()
  }
})

it('refuses another selected account and a live destination change without sending', async () => {
  const current = await conversation()
  try {
    await current.acquire()
    current.selectAnother()
    await expect(current.send()).rejects.toThrow('pegolotti_ai_sharing_destination_changed')
    await expect(current.acquire()).rejects.toThrow('pegolotti_ai_sharing_consent_required')
    await expect(readFile(current.delivered, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await current.router.closeAll()
  }
})
