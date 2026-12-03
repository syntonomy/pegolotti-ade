import { beforeEach, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../bots/bot.test-fixture'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { replyInPegolottiWhatsAppConversation } from './pegolotti-whatsapp-conversation'

const fixtures = vi.hoisted(() => {
  const runtime = { bots: { enabled: vi.fn(), list: vi.fn() } }
  const store = { getRecord: vi.fn(), isSessionInBackground: vi.fn(), getSessionTabId: vi.fn() }
  return {
    runtime,
    state: { activeOrcaProfile: { profile: { id: 'restaurant' } }, runtime },
    host: { deps: { store }, setUserConversationName: vi.fn() },
    start: vi.fn(),
    send: vi.fn(),
    next: vi.fn(),
    dispose: vi.fn()
  }
})

vi.mock('./main-process-state', () => ({ mainProcessState: fixtures.state }))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => fixtures.host
}))
vi.mock('../bots/bot-chat-session', () => ({
  requireStructuredHost: () => Promise.resolve(fixtures.host),
  startBotSession: fixtures.start,
  runtimeBotChats: () => ({ sendToSession: fixtures.send })
}))
vi.mock('../bots/bot-run-turn-watch', () => ({
  watchBotTurnEnds: () => ({ next: fixtures.next, dispose: fixtures.dispose })
}))

const runtime = fixtures.runtime as unknown as OrcaRuntimeService
const principal = makeTestBot({
  id: 'principal',
  agent: 'codex',
  folderWorkspaceId: 'assistant',
  pegolottiManagedRole: 'main-assistant',
  chatSessionId: 'home-chat'
})
const whatsAppSessionId = 'channel-chat'
const input = () => ({
  sessionId: null,
  text: 'Quelles factures sont disponibles ?',
  signal: new AbortController().signal,
  rememberSession: vi.fn(async () => {})
})

beforeEach(() => {
  vi.resetAllMocks()
  fixtures.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
  fixtures.runtime.bots.enabled.mockReturnValue(true)
  fixtures.runtime.bots.list.mockReturnValue([principal])
  fixtures.start.mockResolvedValue(whatsAppSessionId)
  fixtures.host.deps.store.isSessionInBackground.mockReturnValue(true)
  fixtures.host.deps.store.getRecord.mockImplementation((sessionId: string) =>
    sessionId === whatsAppSessionId
      ? {
          provider: 'codex',
          permissionMode: 'ask',
          location: {
            executionHostId: principal.hostId,
            workspaceId: folderWorkspaceKey('assistant'),
            workspaceKind: 'folder',
            wslDistro: null
          }
        }
      : null
  )
})

it('continues the dedicated chat and returns only the response proven for its send', async () => {
  let latestMessageId = 'invoice-question'
  fixtures.send.mockImplementation(
    (_bot, sessionId: string, _text, _run, _from, beforeRun: () => void) => {
      beforeRun()
      return {
        sessionId,
        outcome: { kind: 'sent', clientMessageId: latestMessageId },
        fingerprint: 'body-fingerprint'
      }
    }
  )
  fixtures.next.mockImplementation(({ clientMessageId }) =>
    clientMessageId === 'invoice-question'
      ? { outcome: 'success', message: 'Deux factures.' }
      : { unavailable: 'shared' }
  )
  const first = input()

  await expect(replyInPegolottiWhatsAppConversation(runtime, first)).resolves.toBe('Deux factures.')

  latestMessageId = 'shared-turn'
  fixtures.start.mockRejectedValue(new Error('the saved chat should be reused'))
  await expect(
    replyInPegolottiWhatsAppConversation(runtime, { ...input(), sessionId: 'channel-chat' })
  ).resolves.toBeNull()
})

it('never admits WhatsApp text to the principal home chat', async () => {
  await expect(
    replyInPegolottiWhatsAppConversation(runtime, { ...input(), sessionId: 'home-chat' })
  ).resolves.toBeNull()
  expect(fixtures.send).not.toHaveBeenCalled()
})

it('refuses admission when disconnected while the native send is waiting', async () => {
  const abort = new AbortController()
  fixtures.send.mockImplementation((_bot, _session, _text, _run, _from, beforeRun: () => void) => {
    abort.abort()
    beforeRun()
  })
  await expect(
    replyInPegolottiWhatsAppConversation(runtime, {
      ...input(),
      sessionId: 'channel-chat',
      signal: abort.signal
    })
  ).resolves.toBeNull()
  expect(fixtures.next).not.toHaveBeenCalled()
})

it('does not send after the profile changes while the channel chat is being remembered', async () => {
  const saving = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  fixtures.send.mockImplementation((_bot, sessionId, _text, _run, _from, beforeRun: () => void) => {
    beforeRun()
    return {
      sessionId,
      outcome: { kind: 'sent', clientMessageId: 'private-question' },
      fingerprint: 'private-body'
    }
  })
  fixtures.next.mockResolvedValue({ outcome: 'success', message: 'A private restaurant reply.' })
  const request = replyInPegolottiWhatsAppConversation(runtime, {
    ...input(),
    rememberSession: async () => {
      entered.resolve()
      await saving.promise
    }
  })
  await entered.promise
  fixtures.state.activeOrcaProfile = { profile: { id: 'another-restaurant' } }
  saving.resolve()
  await expect(request).resolves.toBeNull()
})
