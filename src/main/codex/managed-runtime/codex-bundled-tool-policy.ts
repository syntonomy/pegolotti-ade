import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { parse as parseToml } from 'smol-toml'
import { isMacAppStoreBuild } from '../../../shared/mac-app-store'
import { parseTomlKeyPath } from '../configuration/toml/config-toml-key-path'
import { bundledCodexExecutable, readBundledCodexRelease } from './codex-bundled-runtime'
import {
  assertCodexEffectiveHttpMcp,
  assertCodexHttpMcpServer,
  checkCodexMcpConfigValue,
  codexRequestNeedsMcpCheck,
  CodexBundledMcpPolicyViolation
} from './codex-bundled-mcp-policy'
import {
  assertCodexCommandSettings,
  assertCodexProviderSelection,
  CodexBundledCommandSettingsViolation
} from './codex-bundled-command-settings'

const catalogueFile = 'pegolotti-model-catalog.json'
const provenanceFile = 'pegolotti-model-catalog.provenance.json'
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const provenance = z.object({
  schemaVersion: z.literal(1),
  distribution: z.literal('mac-app-store'),
  codexVersion: z.string(),
  projection: z.literal('pegolotti-mas-local-tools-v1'),
  source: z.object({ url: z.string(), sha256 }),
  catalog: z.object({
    file: z.literal(catalogueFile),
    sha256,
    modelCount: z.number().int().positive()
  })
})
const catalogue = z.object({
  models: z
    .array(
      z.object({
        slug: z.string().min(1),
        apply_patch_tool_type: z.null(),
        tool_mode: z.literal('direct')
      })
    )
    .min(1)
})

export class CodexBundledToolPolicyViolation extends Error {
  constructor() {
    super(
      'Les outils locaux de cette édition Mac App Store ne peuvent pas être réactivés par une configuration Codex.'
    )
    this.name = 'CodexBundledToolPolicyViolation'
  }
}

export type CodexBundledToolPolicy = {
  launchArgs: (args: readonly string[]) => string[]
  needsMcpCheck: typeof codexRequestNeedsMcpCheck
  assertMcpRequest: typeof assertCodexEffectiveHttpMcp
  requestParams: (
    method: string,
    params: Record<string, unknown> | undefined
  ) => Record<string, unknown> | undefined
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pathFor(key: string): string[] {
  const parsed = parseTomlKeyPath(key)
  if (!parsed) {
    throw new CodexBundledToolPolicyViolation()
  }
  return parsed.segments
}

function samePath(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((part, index) => part === right[index])
}

function overlaps(left: readonly string[], right: readonly string[]): boolean {
  return left
    .slice(0, Math.min(left.length, right.length))
    .every((part, index) => part === right[index])
}

function makePolicy(cataloguePath: string): CodexBundledToolPolicy {
  const owned: Record<string, unknown> = {
    model_catalog_json: cataloguePath,
    notify: [],
    'features.hooks': false,
    'features.shell_tool': false,
    'features.shell_snapshot': false,
    'features.shell_snapshot_v2': false,
    'features.code_mode': false,
    'features.code_mode_only': false,
    'features.plugins': false,
    'features.apps': false,
    'otel.exporter': 'none',
    'otel.trace_exporter': 'none',
    'otel.metrics_exporter': 'none',
    'features.multi_agent': false,
    'features.multi_env_copy_file': false,
    'features.multi_agent_v2.disable_native_tools': true
  }
  const entries = Object.entries(owned).map(([key, value]) => ({ key, path: pathFor(key), value }))
  const check = (path: readonly string[], value: unknown): boolean => {
    assertCodexCommandSettings(path, value)
    checkCodexMcpConfigValue(path, value)
    const conflicting = entries.filter((entry) => overlaps(path, entry.path))
    if (!conflicting.length) {
      return false
    }
    if (
      conflicting.some(
        (entry) =>
          !samePath(path, entry.path) || JSON.stringify(value) !== JSON.stringify(entry.value)
      )
    ) {
      throw new CodexBundledToolPolicyViolation()
    }
    return true
  }
  const checkWrite = (edit: unknown): void => {
    if (!record(edit) || typeof edit.keyPath !== 'string') {
      throw new CodexBundledToolPolicyViolation()
    }
    check(pathFor(edit.keyPath), edit.value)
  }
  return {
    needsMcpCheck: codexRequestNeedsMcpCheck,
    assertMcpRequest: assertCodexEffectiveHttpMcp,
    launchArgs(args) {
      const retained: string[] = []
      for (let index = 0; index < args.length; index += 1) {
        const token = args[index]
        if (token === '--oss' || token.startsWith('--oss=')) {
          throw new CodexBundledCommandSettingsViolation()
        }
        const config = token === '-c' || token === '--config'
        const inlineConfig = token.startsWith('--config=') || /^-c.+/.test(token)
        if (config || inlineConfig) {
          const value = config ? args[++index] : token.slice(token.startsWith('--') ? 9 : 2)
          const parsed = value === undefined ? null : parseTomlKeyPath(value)
          if (!parsed || value?.[parsed.end] !== '=') {
            throw new CodexBundledToolPolicyViolation()
          }
          let decoded: unknown
          const raw = value.slice(parsed.end + 1)
          try {
            decoded = parseToml(`value = ${raw}`).value
          } catch {
            decoded = raw
          }
          if (!check(parsed.segments, decoded)) {
            retained.push(...(config ? [token, value] : [token]))
          }
          continue
        }
        const toggle = token === '--enable' || token === '--disable'
        const inlineToggle = token.startsWith('--enable=') || token.startsWith('--disable=')
        if (toggle || inlineToggle) {
          const value = toggle ? args[++index] : token.slice(token.indexOf('=') + 1)
          if (!value) {
            throw new CodexBundledToolPolicyViolation()
          }
          for (const feature of value.split(',')) {
            if (entries.some((entry) => overlaps(['features', ...pathFor(feature)], entry.path))) {
              throw new CodexBundledToolPolicyViolation()
            }
          }
          retained.push(...(toggle ? [token, value] : [token]))
          continue
        }
        retained.push(token)
      }
      return [
        ...entries.flatMap(({ key, value }) => ['-c', `${key}=${JSON.stringify(value)}`]),
        ...retained
      ]
    },
    requestParams(method, params) {
      if (method.startsWith('command/exec') || method === 'process/spawn') {
        throw new CodexBundledToolPolicyViolation()
      }
      // The app signs in through its managed-home CLI; these RPCs asynchronously reload MCP.
      if (method === 'account/login/start' || method === 'account/logout') {
        throw new CodexBundledMcpPolicyViolation()
      }
      if (method === 'config/value/write') {
        checkWrite(params)
      } else if (method === 'config/batchWrite') {
        if (!Array.isArray(params?.edits)) {
          throw new CodexBundledToolPolicyViolation()
        }
        params.edits.forEach(checkWrite)
      } else if (method === 'experimentalFeature/enablement/set') {
        if (!record(params?.enablement)) {
          throw new CodexBundledToolPolicyViolation()
        }
        for (const [feature, value] of Object.entries(params.enablement)) {
          check(['features', ...pathFor(feature)], value)
        }
      }
      if (['thread/start', 'thread/resume', 'thread/fork'].includes(method)) {
        assertCodexProviderSelection(params?.modelProvider)
        if (params?.config !== undefined && params.config !== null && !record(params.config)) {
          throw new CodexBundledToolPolicyViolation()
        }
        const config = record(params?.config) ? params.config : {}
        for (const [key, value] of Object.entries(config)) {
          check(pathFor(key), value)
        }
        return { ...params, config: { ...config, ...owned } }
      }
      return params
    }
  }
}

export async function readBundledCodexToolPolicy(
  resourcesDirectory?: string
): Promise<CodexBundledToolPolicy> {
  const release = await readBundledCodexRelease(resourcesDirectory)
  const cataloguePath = join(release.folder, catalogueFile)
  const receiptPath = join(release.folder, provenanceFile)
  const files = await Promise.all([lstat(cataloguePath), lstat(receiptPath)])
  if (
    files.some((file) => !file.isFile()) ||
    files[0].size > 8 * 1024 * 1024 ||
    files[1].size > 16384
  ) {
    throw new Error('Le catalogue Codex intégré est absent ou invalide.')
  }
  const [bytes, receiptBytes] = await Promise.all([
    readFile(cataloguePath),
    readFile(receiptPath, 'utf8')
  ])
  const receipt = provenance.parse(JSON.parse(receiptBytes))
  const models = catalogue.parse(JSON.parse(bytes.toString('utf8'))).models
  if (
    receipt.codexVersion !== release.version ||
    receipt.source.url !==
      `https://raw.githubusercontent.com/openai/codex/rust-v${release.version}/codex-rs/models-manager/models.json` ||
    createHash('sha256').update(bytes).digest('hex') !== receipt.catalog.sha256 ||
    models.length !== receipt.catalog.modelCount ||
    new Set(models.map((model) => model.slug)).size !== models.length
  ) {
    throw new Error('La provenance du catalogue Codex intégré ne correspond pas à cette édition.')
  }
  return makePolicy(cataloguePath)
}

export async function prepareBundledCodexToolLaunch<T extends { command: string; args: string[] }>(
  launch: T
): Promise<{ launch: T; policy: CodexBundledToolPolicy | null }> {
  if (!bundledCodexToolPolicyApplies(launch.command)) {
    return { launch, policy: null }
  }
  const command = launch.command === 'codex' ? bundledCodexExecutable() : launch.command
  const policy = await readBundledCodexToolPolicy()
  return { launch: { ...launch, command, args: policy.launchArgs(launch.args) }, policy }
}

export function bundledCodexToolPolicyApplies(command: string): boolean {
  return (
    (process.mas || isMacAppStoreBuild) &&
    (command === 'codex' || resolve(command) === resolve(bundledCodexExecutable()))
  )
}

export function assertBundledCodexMcpTool(command: string, server: unknown): void {
  if (bundledCodexToolPolicyApplies(command)) {
    assertCodexHttpMcpServer(server)
  }
}

export { guardBundledCodexRequests } from './codex-bundled-request-policy'
