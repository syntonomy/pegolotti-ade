import { describe, expect, it } from 'vitest'
import {
  CodexAppServerRequestError,
  CodexAppServerTimeoutError,
  CodexAppServerUnsupportedError
} from '../../app-server/codex-app-server-request-error'
import type { CodexAppServerRpc } from '../../app-server/codex-app-server-session'
import { codexAiSharingDestination, readCodexSharingDestination } from './codex-sharing-destination'

const selectedContext = { home: '/accounts/selected', cwd: '/restaurant' }

function metadataRpc(auth: () => Promise<unknown>): Pick<CodexAppServerRpc, 'request'> {
  return {
    request: async (method, params) => {
      if (method === 'modelProvider/list') {
        return {
          defaultProviderId: 'openai',
          data: [{ id: 'openai', name: 'OpenAI', baseUrl: null }]
        }
      }
      if (method === 'config/read') {
        return { config: { chatgpt_base_url: 'https://chatgpt.com/backend-api/' } }
      }
      if (
        method === 'getAuthStatus' &&
        params?.includeToken === false &&
        params.refreshToken === false
      ) {
        return auth()
      }
      throw new Error('Workspace routing metadata unavailable')
    }
  }
}

it('resolves the authorized ChatGPT destination using token-free auth metadata without workspace routing', async () => {
  const rpc = metadataRpc(async () => ({ authMethod: 'chatgpt', authToken: null }))
  expect(await readCodexSharingDestination(rpc, selectedContext)).toEqual({
    providerName: 'OpenAI',
    endpoint: 'https://chatgpt.com',
    destinationKey: '17814ae1953e1f5288f54a5fb88a61ea3f275d3e77187f8923edbb38011c8397'
  })
})

it.each([
  new CodexAppServerRequestError('getAuthStatus', -32601, 'Unsupported method'),
  new CodexAppServerUnsupportedError('Unsupported method', 'getAuthStatus', -32601)
])(
  'uses account metadata only when the auth-status method is explicitly unsupported: %s',
  async (missing) => {
    const rpc = metadataRpc(async () => {
      throw missing
    })
    const request = rpc.request
    rpc.request = async (method, params, options) =>
      method === 'account/read' ? { account: { type: 'apiKey' } } : request(method, params, options)
    expect(await readCodexSharingDestination(rpc, selectedContext)).toMatchObject({
      providerName: 'OpenAI',
      endpoint: 'https://api.openai.com'
    })
  }
)

it.each([
  new CodexAppServerTimeoutError('Authentication metadata unavailable'),
  new CodexAppServerRequestError(
    'getAuthStatus',
    -32001,
    'method not found in authentication policy'
  ),
  new CodexAppServerRequestError('config/read', -32601, 'Unsupported method')
])(
  'refuses unavailable auth metadata without falling back on a different account read: %s',
  async (failure) => {
    const rpc = metadataRpc(async () => {
      throw failure
    })
    const request = rpc.request
    rpc.request = async (method, params, options) =>
      method === 'account/read'
        ? { account: { type: 'chatgpt' } }
        : request(method, params, options)
    expect(await readCodexSharingDestination(rpc, selectedContext)).toBeNull()
  }
)

it('does not interpret an unknown OAuth mode as a ChatGPT account', async () => {
  expect(
    await readCodexSharingDestination(
      metadataRpc(async () => ({ authMethod: 'oauth', authToken: null })),
      selectedContext
    )
  ).toBeNull()
})

describe('Codex data-sharing destination', () => {
  it('identifies the authenticated endpoint with the packaged ChatGPT URL default', () => {
    expect(
      codexAiSharingDestination({
        providers: {
          defaultProviderId: 'openai',
          data: [{ id: 'openai', name: 'OpenAI', baseUrl: null }]
        },
        config: { config: { chatgpt_base_url: 'https://chatgpt.com/backend-api/' } },
        account: { account: { type: 'chatgpt' } }
      })
    ).toEqual({
      display: { providerName: 'OpenAI', endpoint: 'https://chatgpt.com' },
      identity: ['openai', 'OpenAI', 'https://chatgpt.com/backend-api/codex']
    })
    expect(
      codexAiSharingDestination({
        providers: {
          defaultProviderId: 'openai',
          data: [{ id: 'openai', name: 'OpenAI', baseUrl: null }]
        },
        config: { config: { chatgpt_base_url: 'https://chatgpt.com/backend-api/' } },
        account: { account: { type: 'apiKey' } }
      })
    ).toEqual({
      display: { providerName: 'OpenAI', endpoint: 'https://api.openai.com' },
      identity: ['openai', 'OpenAI', 'https://api.openai.com/v1']
    })
    expect(
      codexAiSharingDestination({
        providers: {
          defaultProviderId: 'openai',
          data: [{ id: 'openai', name: 'OpenAI', baseUrl: null }]
        },
        config: { config: { chatgpt_base_url: 'https://chatgpt.com/backend-api/' } },
        account: { account: null }
      })
    ).toBeNull()
  })

  it('refuses unresolved OpenAI endpoint overrides', () => {
    for (const config of [
      { openai_base_url: 'https://api.example/v1' },
      { chatgpt_base_url: 'https://chatgpt.com/backend-api' },
      { chatgpt_base_url: 'https://chatgpt.example/backend-api/' }
    ]) {
      expect(
        codexAiSharingDestination({
          providers: {
            defaultProviderId: 'openai',
            data: [{ id: 'openai', name: 'OpenAI', baseUrl: null }]
          },
          config: { config },
          account: { account: { type: 'chatgpt' } }
        })
      ).toBeNull()
    }
  })

  it('uses the effective provider and hides query credentials from the display', () => {
    expect(
      codexAiSharingDestination({
        providers: {
          defaultProviderId: 'gateway',
          data: [
            { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
            { id: 'gateway', name: 'Company gateway', baseUrl: 'https://ai.example/v2?key=private' }
          ]
        },
        config: { config: { model_provider: 'openai' } },
        account: { account: { type: 'apiKey' } }
      })
    ).toEqual({
      display: { providerName: 'Company gateway', endpoint: 'https://ai.example' },
      identity: ['gateway', 'Company gateway', 'https://ai.example/v2?key=private']
    })
  })

  it('refuses a credential-bearing or unsupported endpoint', () => {
    for (const baseUrl of ['https://secret:password@ai.example/v1', 'file:///private/model']) {
      expect(
        codexAiSharingDestination({
          providers: {
            defaultProviderId: 'gateway',
            data: [{ id: 'gateway', name: 'Gateway', baseUrl }]
          },
          config: { config: {} },
          account: { account: null }
        })
      ).toBeNull()
    }
  })

  it('keeps a resumed thread on its saved provider rather than the current default', () => {
    expect(
      codexAiSharingDestination({
        providers: {
          defaultProviderId: 'openai',
          data: [
            { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
            { id: 'gateway', name: 'Company gateway', baseUrl: 'https://ai.example/v2' }
          ]
        },
        config: { config: {} },
        account: { account: { type: 'apiKey' } },
        thread: { thread: { modelProvider: 'gateway' } }
      })
    ).toEqual({
      display: { providerName: 'Company gateway', endpoint: 'https://ai.example' },
      identity: ['gateway', 'Company gateway', 'https://ai.example/v2']
    })
  })
})
