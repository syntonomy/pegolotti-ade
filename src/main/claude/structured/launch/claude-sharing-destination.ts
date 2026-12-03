import { createHash } from 'node:crypto'
import type { AgentSessionSharingDestination } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import { record } from './claude-structured-model-catalog'
import { overlayEnvironmentVariables } from '../../../../shared/shell/launch/environment-overlay'

const PROVIDERS = {
  firstParty: { name: 'Anthropic', variable: 'ANTHROPIC_BASE_URL', flag: '' },
  bedrock: {
    name: 'Amazon Bedrock',
    variable: 'ANTHROPIC_BEDROCK_BASE_URL',
    flag: 'CLAUDE_CODE_USE_BEDROCK'
  },
  vertex: {
    name: 'Google Cloud (Vertex AI)',
    variable: 'ANTHROPIC_VERTEX_BASE_URL',
    flag: 'CLAUDE_CODE_USE_VERTEX'
  },
  foundry: {
    name: 'Microsoft Foundry',
    variable: 'ANTHROPIC_FOUNDRY_BASE_URL',
    flag: 'CLAUDE_CODE_USE_FOUNDRY'
  },
  anthropicAws: {
    name: 'Claude Platform sur AWS',
    variable: 'ANTHROPIC_AWS_BASE_URL',
    flag: 'CLAUDE_CODE_USE_ANTHROPIC_AWS'
  },
  anthropicGoogleCloud: {
    name: 'Claude sur Google Cloud',
    variable: 'ANTHROPIC_GOOGLE_CLOUD_BASE_URL',
    flag: 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD'
  },
  mantle: {
    name: 'Amazon Bedrock Mantle',
    variable: 'ANTHROPIC_BEDROCK_MANTLE_BASE_URL',
    flag: 'CLAUDE_CODE_USE_MANTLE'
  }
} as const

const ROUTING_KEYS = new Set([
  ...Object.values(PROVIDERS).flatMap(({ variable, flag }) => [variable, flag]),
  'ANTHROPIC_FOUNDRY_RESOURCE',
  'CLOUD_ML_REGION',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'GOOGLE_CLOUD_PROJECT',
  'GCLOUD_PROJECT',
  'ANTHROPIC_GOOGLE_CLOUD_LOCATION',
  'ANTHROPIC_GOOGLE_CLOUD_PROJECT',
  'ANTHROPIC_GOOGLE_CLOUD_WORKSPACE_ID',
  'ANTHROPIC_AWS_WORKSPACE_ID',
  'AWS_REGION',
  'AWS_DEFAULT_REGION',
  'AWS_PROFILE',
  'AWS_CONFIG_FILE',
  'AWS_ENDPOINT_URL',
  'AWS_ENDPOINT_URL_BEDROCK',
  'AWS_ENDPOINT_URL_BEDROCK_RUNTIME'
])

/** Retain routing inputs in memory, without authentication keys or custom headers. */
export function claudeSharingRoutingEnvironment(
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const entries = Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const selected: Record<string, string> = {}
  for (const [key, value] of entries) {
    const name = platform === 'win32' ? key.toUpperCase() : key
    if (
      (ROUTING_KEYS.has(name) || name.startsWith('VERTEX_REGION_')) &&
      !Object.hasOwn(selected, name)
    ) {
      selected[name] = value
    }
  }
  return selected
}

function isProvider(value: unknown): value is keyof typeof PROVIDERS {
  return typeof value === 'string' && Object.hasOwn(PROVIDERS, value)
}

function enabled(value: string | undefined): boolean {
  return !!value?.trim() && !['0', 'false', 'off', 'no'].includes(value.trim().toLowerCase())
}

function defaultEndpoint(
  provider: keyof typeof PROVIDERS,
  env: Record<string, string>
): string | null {
  if (provider === 'firstParty') {
    return 'https://api.anthropic.com'
  }
  if (provider === 'foundry') {
    const resource = env.ANTHROPIC_FOUNDRY_RESOURCE
    return resource && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/.test(resource)
      ? `https://${resource}.services.ai.azure.com/anthropic`
      : null
  }
  if (provider === 'vertex') {
    const region = env.CLOUD_ML_REGION
    if (!region || Object.keys(env).some((key) => key.startsWith('VERTEX_REGION_') && env[key])) {
      return null
    }
    if (region === 'global') {
      return 'https://aiplatform.googleapis.com'
    }
    if (region === 'eu' || region === 'us') {
      return `https://aiplatform.${region}.rep.googleapis.com`
    }
    return /^[a-z]+-[a-z]+\d+$/.test(region) ? `https://${region}-aiplatform.googleapis.com` : null
  }
  // AWS profiles can override regions/endpoints; an unobserved SDK default cannot authorize a destination.
  return null
}

function firstPartyHost(provider: keyof typeof PROVIDERS, hostname: string): boolean {
  if (provider === 'firstParty') {
    return hostname === 'api.anthropic.com'
  }
  if (provider === 'bedrock' || provider === 'mantle') {
    return /\.amazonaws\.com(?:\.cn)?$/.test(hostname)
  }
  if (provider === 'vertex') {
    return hostname.endsWith('.googleapis.com')
  }
  if (provider === 'foundry') {
    return hostname.endsWith('.services.ai.azure.com')
  }
  if (provider === 'anthropicAws') {
    return hostname.endsWith('.api.aws')
  }
  return hostname.endsWith('.googleapis.com')
}

export function claudeSharingDestination(input: {
  initialization: unknown
  settings: unknown
  environment: Readonly<Record<string, string>>
  accountHome: string
  platform?: NodeJS.Platform
}): AgentSessionSharingDestination | null {
  const account = record(record(input.initialization)?.account)
  const effective = record(record(input.settings)?.effective)
  const provider = account?.apiProvider
  if (!effective || !account || !isProvider(provider)) {
    return null
  }
  const settingEnv = record(effective.env)
  if (effective.env !== undefined && !settingEnv) {
    return null
  }
  const configured: Record<string, string> = {}
  for (const [key, value] of Object.entries(settingEnv ?? {})) {
    if (typeof value !== 'string') {
      return null
    }
    configured[key] = value
  }
  const platform = input.platform ?? process.platform
  const env = claudeSharingRoutingEnvironment(
    overlayEnvironmentVariables(input.environment, configured, platform),
    platform
  )
  const selected = provider
  if (
    Object.entries(PROVIDERS).some(([id, entry]) => id !== selected && enabled(env[entry.flag]))
  ) {
    return null
  }
  const providerInfo = PROVIDERS[selected]
  const baseUrl = env[providerInfo.variable]?.trim() || defaultEndpoint(selected, env)
  if (!baseUrl) {
    return null
  }
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    return null
  }
  const providerName = firstPartyHost(selected, url.hostname)
    ? providerInfo.name
    : `Passerelle compatible Claude (${providerInfo.name})`
  const identity = [
    'claude',
    input.accountHome,
    selected,
    url.href,
    Object.entries(env).sort(([a], [b]) => a.localeCompare(b)),
    ['email', 'organization', 'subscriptionType', 'tokenSource', 'apiKeySource'].map((key) =>
      typeof account[key] === 'string' ? account[key] : null
    )
  ]
  return {
    providerName,
    endpoint: url.origin,
    destinationKey: createHash('sha256').update(JSON.stringify(identity)).digest('hex')
  }
}
