import { describe, expect, it } from 'vitest'
import { claudeSharingDestination } from './claude-sharing-destination'

describe('Claude inference destination from the selected CLI account', () => {
  it('identifies the direct Anthropic API from an explicit first-party CLI observation', () => {
    const destination = claudeSharingDestination({
      initialization: { account: { apiProvider: 'firstParty', tokenSource: 'oauth' } },
      settings: { effective: {} },
      environment: {},
      accountHome: '/isolated/claude'
    })
    expect(destination?.providerName).toBe('Anthropic')
    expect(destination?.endpoint).toBe('https://api.anthropic.com')
  })

  it('uses the effective settings gateway and keeps tenant paths and credentials out of display', () => {
    const observation = {
      initialization: { account: { apiProvider: 'firstParty' } },
      settings: {
        effective: {
          env: {
            ANTHROPIC_BASE_URL: 'https://gateway.example/tenant-a?key=private-value',
            ANTHROPIC_API_KEY: 'private-api-key'
          }
        }
      },
      environment: { ANTHROPIC_BASE_URL: 'https://old.example/v1' },
      accountHome: '/isolated/claude'
    }
    const destination = claudeSharingDestination(observation)
    expect(destination?.providerName).toBe('Passerelle compatible Claude (Anthropic)')
    expect(destination?.endpoint).toBe('https://gateway.example')
    expect(JSON.stringify(destination)).not.toContain('private-')
    expect(JSON.stringify(destination)).not.toContain('tenant-a')
    const otherTenant = claudeSharingDestination({
      ...observation,
      settings: {
        effective: {
          env: { ANTHROPIC_BASE_URL: 'https://gateway.example/tenant-b?key=private-value' }
        }
      }
    })
    expect(destination?.destinationKey).not.toBe(otherTenant?.destinationKey)
  })

  it('keeps a configured Bedrock endpoint separate from the direct Anthropic service', () => {
    const destination = claudeSharingDestination({
      initialization: { account: { apiProvider: 'bedrock' } },
      settings: {
        effective: {
          env: {
            CLAUDE_CODE_USE_BEDROCK: '1',
            ANTHROPIC_BEDROCK_BASE_URL: 'https://bedrock-runtime.eu-west-3.amazonaws.com'
          }
        }
      },
      environment: {},
      accountHome: '/isolated/claude'
    })
    expect(destination?.providerName).toBe('Amazon Bedrock')
    expect(destination?.endpoint).toBe('https://bedrock-runtime.eu-west-3.amazonaws.com')
  })

  it('refuses a Bedrock SDK endpoint that the observed settings do not identify', () => {
    expect(
      claudeSharingDestination({
        initialization: { account: { apiProvider: 'bedrock' } },
        settings: { effective: { env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'company' } } },
        environment: {},
        accountHome: '/isolated/claude'
      })
    ).toBeNull()
  })

  it('identifies the documented Vertex multi-region host and refuses unobserved model regions', () => {
    const observation = {
      initialization: { account: { apiProvider: 'vertex' } },
      settings: { effective: {} },
      environment: { CLAUDE_CODE_USE_VERTEX: '1', CLOUD_ML_REGION: 'eu' },
      accountHome: '/isolated/claude'
    }
    expect(claudeSharingDestination(observation)?.endpoint).toBe(
      'https://aiplatform.eu.rep.googleapis.com'
    )
    expect(
      claudeSharingDestination({
        ...observation,
        environment: {
          ...observation.environment,
          VERTEX_REGION_CLAUDE_SONNET: 'us-east5'
        }
      })
    ).toBeNull()
  })

  it('resolves a bare Microsoft Foundry resource without presenting it as Anthropic', () => {
    const destination = claudeSharingDestination({
      initialization: { account: { apiProvider: 'foundry' } },
      settings: { effective: { env: { ANTHROPIC_FOUNDRY_RESOURCE: 'restaurant-demo' } } },
      environment: { CLAUDE_CODE_USE_FOUNDRY: '1' },
      accountHome: '/isolated/claude'
    })
    expect(destination?.providerName).toBe('Microsoft Foundry')
    expect(destination?.endpoint).toBe('https://restaurant-demo.services.ai.azure.com')
  })

  it('does not fall back to Anthropic when the reported provider conflicts with cloud routing', () => {
    expect(
      claudeSharingDestination({
        initialization: { account: { apiProvider: 'firstParty' } },
        settings: { effective: {} },
        environment: { CLAUDE_CODE_USE_VERTEX: '1' },
        accountHome: '/isolated/claude'
      })
    ).toBeNull()
    expect(
      claudeSharingDestination({
        initialization: { account: { apiProvider: 'gateway' } },
        settings: { effective: {} },
        environment: {},
        accountHome: '/isolated/claude'
      })
    ).toBeNull()
  })

  it('replaces differently cased Windows routing keys using the effective settings', () => {
    const destination = claudeSharingDestination({
      initialization: { account: { apiProvider: 'firstParty' } },
      settings: { effective: { env: { anthropic_base_url: 'https://selected.example/api' } } },
      environment: { ANTHROPIC_BASE_URL: 'https://old.example/api' },
      accountHome: 'C:\\isolated\\claude',
      platform: 'win32'
    })
    expect(destination?.endpoint).toBe('https://selected.example')
  })

  it('does not reuse consent after the account home changes and refuses URL credentials', () => {
    const observation = {
      initialization: { account: { apiProvider: 'firstParty', email: 'demo@example.invalid' } },
      settings: { effective: {} },
      environment: {},
      accountHome: '/isolated/account-one'
    }
    const first = claudeSharingDestination(observation)
    const second = claudeSharingDestination({
      ...observation,
      accountHome: '/isolated/account-two'
    })
    expect(first?.destinationKey).not.toBe(second?.destinationKey)
    expect(
      claudeSharingDestination({
        ...observation,
        environment: {
          ANTHROPIC_BASE_URL: 'https://user:password@gateway.example'
        }
      })
    ).toBeNull()
  })
})
