import { describe, expect, it } from 'vitest'
import { codexAiSharingDestination } from './codex-sharing-destination'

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
