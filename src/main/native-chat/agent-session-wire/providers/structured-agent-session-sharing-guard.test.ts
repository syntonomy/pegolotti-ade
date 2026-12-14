import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  StructuredAgentSessionSharingGuard,
  type AgentSessionSharingAuthorization
} from './structured-agent-session-sharing-guard'
import { StructuredAgentSessionAdapterRouter } from './structured-agent-session-adapter-router'
import type { StructuredAgentSessionAdapter } from './structured-agent-session-adapter'
import { claudeAndCodexAgents } from './testing/structured-agent-session-adapter-router.test-fixture'
import { AgentSessionAcquisitionRefusal } from './structured-agent-session-adapter-errors'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  createPegolottiAiSharingPolicy,
  type PegolottiAiSharingPolicySettings
} from '../../../pegolotti/ai-sharing-authorization'

const destination = vi.hoisted(() => ({
  providerName: 'Connected provider',
  endpoint: 'https://provider.example',
  destinationKey: 'destination-one'
}))

vi.mock('../../../pegolotti/ai-sharing-destination', () => ({
  resolvePegolottiAiDestination: async () => ({ ...destination })
}))

const acquire = {
  identity: {
    sessionId: 'private-chat',
    workspaceId: 'restaurant-folder',
    hostId: 'local',
    agent: 'codex' as const,
    providerHandle: null
  },
  fence: 1,
  spawnToken: 'owned-provider'
}

const sinkDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    sinkDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true }))
  )
})

async function delayedAuthorization() {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-stopped-transmission-'))
  sinkDirectories.push(directory)
  const sink = join(directory, 'provider-input.txt')
  const approval = Promise.withResolvers<AgentSessionSharingAuthorization>()
  const guard = new StructuredAgentSessionSharingGuard(
    {
      authorize: () => approval.promise,
      subscribe: () => () => {}
    },
    async () => true,
    () => {}
  )
  return {
    guard,
    sink,
    deliver: () => writeFile(sink, 'Fictional restaurant context for the provider'),
    authorize: () =>
      approval.resolve({ assertCurrent: () => {}, destinationKey: 'destination-one' })
  }
}

function fixture() {
  let settings: PegolottiAiSharingPolicySettings = {}
  const listeners = new Set<() => void>()
  const delivered: string[] = []
  let liveDestination = { ...destination }
  const update = (next: PegolottiAiSharingPolicySettings) => {
    settings = next
    listeners.forEach((listener) => listener())
  }
  const grant = (grantedAt = '2026-12-03T10:00:00.000Z') =>
    update({
      pegolottiAiSharingConsents: {
        'destination-one': { disclosureVersion: 1, grantedAt }
      }
    })
  const adapter: StructuredAgentSessionAdapter = {
    supportsLocation: () => true,
    acquire: async () => ({
      acquisitionGeneration: 'provider-child',
      process: { hostId: 'local', pid: 123, processStartTimeMs: 1, spawnToken: 'owned-provider' }
    }),
    open: async () => ({ reportedOptions: {} }),
    readAiSharingDestination: async () => liveDestination,
    dispatch: async (input) => {
      await input.beforeDispatch?.()
      input.signal?.throwIfAborted()
      for (const block of input.body.blocks) {
        if (block.type === 'text') {
          delivered.push(block.text)
        }
      }
      return { state: 'admitted' }
    },
    answerPrompt: async (input) => {
      await input.commit()
    },
    setOption: async () => {},
    cancelTurn: async () => ({ cancelled: true }),
    releaseAcquisition: async () => true,
    closeSession: async () => true
  }
  const policy = createPegolottiAiSharingPolicy({
    isRequired: () => true,
    profileId: () => 'restaurant-profile',
    getSettings: () => settings,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  })
  const router = new StructuredAgentSessionAdapterRouter(
    claudeAndCodexAgents(adapter),
    async () => {},
    policy
  )
  const send = (beforeDispatch?: () => Promise<void>) =>
    router.dispatch({
      sessionId: 'private-chat',
      clientMessageId: 'invoice-question',
      fence: 1,
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Private invoice: supplier balance 200 EUR' }]
      },
      beforeDispatch
    })
  return {
    router,
    delivered,
    send,
    update,
    grant,
    changeDestination: () => {
      liveDestination = { ...destination, destinationKey: 'destination-two' }
    }
  }
}

beforeEach(() => {
  destination.destinationKey = 'destination-one'
})

describe('Pegolotti provider transmission consent', () => {
  it('refuses to acquire a provider before the user authorizes its destination', async () => {
    const { router, delivered } = fixture()
    await expect(router.acquire(acquire)).rejects.toMatchObject({
      code: 'agent_session_operation_invalid',
      reason: 'aiSharingConsentRequired'
    })
    expect(delivered).toEqual([])
  })

  it('delivers an explicitly authorized request to the same live destination', async () => {
    const { router, grant, send, delivered } = fixture()
    grant()
    await router.acquire(acquire)
    await send()
    expect(delivered).toEqual(['Private invoice: supplier balance 200 EUR'])
    await router.closeAll()
  })

  it('keeps an awaiting send revoked when consent is withdrawn and later granted again', async () => {
    const { router, grant, update, send, delivered } = fixture()
    grant()
    await router.acquire(acquire)
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const sending = send(async () => {
      started.resolve()
      await resume.promise
    })
    const refused = expect(sending).rejects.toMatchObject({
      code: 'agent_session_operation_invalid',
      reason: 'aiSharingRevoked'
    })
    await started.promise
    update({})
    grant('2026-12-03T11:00:00.000Z')
    resume.resolve()
    await refused
    expect(delivered).toEqual([])
    await router.closeAll()
  })

  it('refuses a live child that changed its actual provider destination', async () => {
    const { router, grant, changeDestination, send, delivered } = fixture()
    grant()
    await router.acquire(acquire)
    changeDestination()
    await expect(send()).rejects.toMatchObject({
      code: 'agent_session_operation_invalid',
      reason: 'aiSharingRevoked'
    })
    expect(delivered).toEqual([])
    await router.closeAll()
  })

  it('prevents an independent generation stopped between approval and lease registration', async () => {
    const { guard, sink, authorize, deliver } = await delayedAuthorization()
    const generation = guard.independent({ agent: 'codex' }, deliver)
    const refusal = expect(generation).rejects.toThrow('pegolotti_ai_sharing_stopped')
    authorize()
    queueMicrotask(() => guard.stop())
    await refusal
    await expect(readFile(sink, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('prevents an acquisition stopped before its approved lease is registered', async () => {
    const { guard, sink, authorize, deliver } = await delayedAuthorization()
    const starting = guard.acquire({ agent: 'codex', sessionId: 'private-chat' }).then(deliver)
    const refusal = expect(starting).rejects.toThrow('pegolotti_ai_sharing_stopped')
    authorize()
    queueMicrotask(() => guard.stop())
    await refusal
    await expect(readFile(sink, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('names a chat under its held lease and quietly skips a chat at rest', async () => {
    const guard = new StructuredAgentSessionSharingGuard(
      {
        authorize: async (context) => {
          if (!context.launchEnv) {
            throw new AgentSessionAcquisitionRefusal(
              'pegolotti_ai_sharing_consent_required',
              'aiSharingDestinationUnresolved'
            )
          }
          return { assertCurrent: () => {}, destinationKey: 'destination-one' }
        },
        subscribe: () => () => {}
      },
      async () => true,
      () => {}
    )
    await guard.acquire({ agent: 'codex', sessionId: 'held-chat', launchEnv: {} })
    const rename = vi.fn(async () => 'renamed')
    const record = (sessionId: string) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard reads only the session id and provider.
      ({ sessionId, provider: 'codex' }) as AgentSessionRecord

    await expect(guard.ownConversation(record('held-chat'), rename)).resolves.toBe('renamed')
    await expect(guard.ownConversation(record('resting-chat'), rename)).resolves.toBeUndefined()
    expect(rename).toHaveBeenCalledTimes(1)
  })
})
