import { parseTomlKeyPath } from '../configuration/toml/config-toml-key-path'
import {
  assertCodexCommandSettings,
  assertCodexProviderSelection
} from './codex-bundled-command-settings'

type JsonRecord = Record<string, unknown>
type MetadataRequest = (method: string, params: JsonRecord) => Promise<unknown>

export class CodexBundledMcpPolicyViolation extends Error {
  constructor() {
    super(
      'Cette édition Mac App Store accepte les outils MCP par URL HTTP(S). Utilisez une URL ou un hôte distant pour cet outil ; les commandes MCP locales ne sont pas disponibles.'
    )
    this.name = 'CodexBundledMcpPolicyViolation'
  }
}

function record(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function refuse(): never {
  throw new CodexBundledMcpPolicyViolation()
}

function webUrl(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false
  }
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

const processFields = new Set(['command', 'args', 'env', 'env_vars', 'cwd', 'http_headers_helper'])

export function assertCodexHttpMcpServer(server: unknown, allowDisabled = false): void {
  if (!record(server)) {
    refuse()
  }
  if (server.http_headers_helper != null) {
    refuse()
  }
  if (allowDisabled && server.enabled === false) {
    return
  }
  if (
    Object.keys(server).some((key) => processFields.has(key) && server[key] != null) ||
    !webUrl(server.url)
  ) {
    refuse()
  }
}

export function checkCodexMcpConfigValue(path: readonly string[], value: unknown): boolean {
  const root = path.indexOf('mcp_servers')
  if (root === -1) {
    return false
  }
  const tail = path.slice(root + 1)
  if (tail.length === 0) {
    if (!record(value)) {
      refuse()
    }
    Object.values(value).forEach((server) => assertCodexHttpMcpServer(server, true))
  } else if (tail.length === 1) {
    assertCodexHttpMcpServer(value, true)
  } else if (processFields.has(tail[1])) {
    refuse()
  } else if (tail[1] === 'url' && (tail.length !== 2 || !webUrl(value))) {
    refuse()
  } else if (tail[1] === 'enabled' && (tail.length !== 2 || typeof value !== 'boolean')) {
    refuse()
  }
  return true
}

function pathFor(key: string): string[] {
  return parseTomlKeyPath(key)?.segments ?? refuse()
}

function put(config: JsonRecord, path: readonly string[], value: unknown): void {
  let target = config
  for (const key of path.slice(0, -1)) {
    const prior = target[key]
    const next = record(prior) ? { ...prior } : {}
    target[key] = next
    target = next
  }
  const last = path.at(-1)
  if (last !== undefined) {
    target[last] = mergeTables(target[last], value)
  }
}

function mergeTables(prior: unknown, value: unknown): unknown {
  if (!record(prior) || !record(value)) {
    return value
  }
  const merged = { ...prior }
  for (const [key, next] of Object.entries(value)) {
    merged[key] = mergeTables(prior[key], next)
  }
  return merged
}

const activating = new Set([
  'thread/start',
  'thread/resume',
  'thread/fork',
  'turn/start',
  'account/read',
  'modelProvider/list',
  'model/list',
  'config/mcpServer/reload',
  'mcpServerStatus/list',
  'mcpServer/oauth/login',
  'mcpServer/tool/call',
  'mcpServer/resource/read',
  'mcpServer/event/stream/start',
  'experimentalFeature/enablement/set'
])

export function codexRequestNeedsMcpCheck(method: string, params?: JsonRecord): boolean {
  return (
    activating.has(method) ||
    (['config/value/write', 'config/batchWrite'].includes(method) &&
      (params?.reloadUserConfig === true ||
        (typeof params?.keyPath === 'string' && pathFor(params.keyPath).includes('mcp_servers')) ||
        (Array.isArray(params?.edits) &&
          params.edits.some(
            (edit) =>
              record(edit) &&
              typeof edit.keyPath === 'string' &&
              pathFor(edit.keyPath).includes('mcp_servers')
          ))))
  )
}

export async function assertCodexEffectiveHttpMcp(
  read: MetadataRequest,
  cwd: string,
  method: string,
  params?: JsonRecord
): Promise<string[]> {
  const directory = typeof params?.cwd === 'string' ? params.cwd : cwd
  const reply = await read('config/read', { cwd: directory })
  if (!record(reply) || !record(reply.config)) {
    refuse()
  }
  const config = { ...reply.config }
  if (record(params?.config)) {
    for (const [key, value] of Object.entries(params.config)) {
      put(config, pathFor(key), value)
    }
  }
  const edits =
    method === 'config/value/write'
      ? [params]
      : method === 'config/batchWrite' && Array.isArray(params?.edits)
        ? params.edits
        : []
  for (const edit of edits) {
    if (record(edit) && typeof edit.keyPath === 'string') {
      put(config, pathFor(edit.keyPath), edit.value)
    }
  }
  assertCodexCommandSettings([], config)
  if (['thread/resume', 'thread/fork', 'turn/start'].includes(method)) {
    if (typeof params?.threadId !== 'string') {
      refuse()
    }
    const response = await read('thread/read', { threadId: params.threadId, includeTurns: false })
    if (
      !record(response) ||
      !record(response.thread) ||
      typeof response.thread.modelProvider !== 'string'
    ) {
      refuse()
    }
    assertCodexProviderSelection(response.thread.modelProvider)
  }
  const servers = config.mcp_servers ?? {}
  if (!record(servers)) {
    refuse()
  }
  Object.values(servers).forEach((server) => assertCodexHttpMcpServer(server, true))
  return Object.keys(servers)
}
