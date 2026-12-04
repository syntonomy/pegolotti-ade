import { afterEach, expect, it, vi } from 'vitest'
import type {
  CodexAppServerInvocation,
  CodexAppServerRpc
} from '../codex/app-server/codex-app-server-session'
import { agentSessionRecordFixture } from '../native-chat/testing/agent-session-record-test-fixture'
import { codexProviderHandle } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { resolvePegolottiAiDestination } from './ai-sharing-destination'

const source = vi.hoisted(() => ({ available: true, targetThreadPresent: false }))

vi.mock('../native-chat/agent-launch/structured-agent-command-resolution', () => ({
  resolveStructuredAgentCommandAsync: async () => ({ command: '/bundled/codex', prefixArgs: [] })
}))

vi.mock('../codex/app-server/codex-app-server-session', () => ({
  runCodexAppServerSession: async (
    invocation: CodexAppServerInvocation,
    read: (rpc: CodexAppServerRpc) => Promise<unknown>
  ) =>
    read({
      notify: () => {},
      request: async (method, params) => {
        const home = invocation.env?.CODEX_HOME
        if (method === 'thread/read') {
          if (
            home === '/accounts/selected' &&
            source.targetThreadPresent &&
            params?.threadId === 'saved-restaurant-thread' &&
            params.includeTurns === false
          ) {
            return { thread: { modelProvider: 'migrated-gateway' } }
          }
          if (
            !source.available ||
            home !== '/accounts/original' ||
            params?.threadId !== 'saved-restaurant-thread' ||
            params.includeTurns !== false
          ) {
            throw new Error('The saved thread is not available in this account home')
          }
          return { thread: { modelProvider: 'gateway' } }
        }
        if (home !== '/accounts/selected') {
          throw new Error('Destination configuration must come from the selected account')
        }
        if (method === 'modelProvider/list') {
          return {
            defaultProviderId: 'openai',
            data: [
              { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
              {
                id: 'gateway',
                name: 'Restaurant gateway',
                baseUrl: 'https://gateway.selected.example/v2'
              },
              {
                id: 'migrated-gateway',
                name: 'Migrated gateway',
                baseUrl: 'https://gateway.migrated.example/v3'
              }
            ]
          }
        }
        if (method === 'config/read') {
          return { config: {} }
        }
        if (method === 'getAuthStatus') {
          return { authMethod: 'apikey', authToken: null }
        }
        throw new Error('Unsupported metadata request')
      }
    })
}))

afterEach(() => {
  source.available = true
  source.targetThreadPresent = false
})

function conversationRequest() {
  return {
    agent: 'codex',
    accountHome: { variable: 'CODEX_HOME' as const, path: '/accounts/selected' },
    launchDirectory: '/restaurant',
    launchEnv: {},
    record: agentSessionRecordFixture({
      sessionId: 'restaurant-chat',
      provider: 'codex',
      accountHome: { variable: 'CODEX_HOME', path: '/accounts/founding' },
      launchedAccount: {
        fence: 1,
        accountHome: { variable: 'CODEX_HOME', path: '/accounts/original' }
      },
      providerHandleChain: [
        {
          linkId: 'saved-link',
          origin: 'created',
          mintedAtFence: 1,
          observedAt: 1,
          handle: codexProviderHandle('saved-restaurant-thread')
        }
      ]
    })
  }
}

it('resolves a saved provider against the selected account before migration and refuses missing source metadata', async () => {
  const request = conversationRequest()
  expect(await resolvePegolottiAiDestination(request, {})).toMatchObject({
    providerName: 'Restaurant gateway',
    endpoint: 'https://gateway.selected.example'
  })
  source.available = false
  expect(await resolvePegolottiAiDestination(request, {})).toBeNull()
})

it('uses the existing target thread provider when the previous account home is no longer available', async () => {
  source.available = false
  source.targetThreadPresent = true
  expect(await resolvePegolottiAiDestination(conversationRequest(), {})).toMatchObject({
    providerName: 'Migrated gateway',
    endpoint: 'https://gateway.migrated.example'
  })
})
