import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import {
  CodexBundledToolPolicyViolation,
  guardBundledCodexRequests,
  readBundledCodexToolPolicy
} from './codex-bundled-tool-policy'
import { CodexBundledMcpPolicyViolation } from './codex-bundled-mcp-policy'
import { CodexBundledCommandSettingsViolation } from './codex-bundled-command-settings'

const resources: string[] = []

afterEach(async () => {
  await Promise.all(
    resources.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function policy() {
  const directory = await mkdtemp(join(tmpdir(), 'codex-bundled-tool-policy-'))
  resources.push(directory)
  const runtime = join(directory, 'codex-runtime')
  for (const executable of ['bin/codex', 'bin/codex-code-mode-host', 'codex-path/rg']) {
    const path = join(runtime, executable)
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, 'fixture executable; never launched')
    await chmod(path, 0o700)
  }
  await writeFile(
    join(runtime, 'manifest.json'),
    JSON.stringify({ schemaVersion: 1, version: '0.173.0', platform: 'darwin', arch: process.arch })
  )
  const bytes = JSON.stringify({
    models: [{ slug: 'fixture-model', apply_patch_tool_type: null, tool_mode: 'direct' }]
  })
  await writeFile(join(runtime, 'pegolotti-model-catalog.json'), bytes)
  await writeFile(
    join(runtime, 'pegolotti-model-catalog.provenance.json'),
    JSON.stringify({
      schemaVersion: 1,
      distribution: 'mac-app-store',
      codexVersion: '0.173.0',
      projection: 'pegolotti-mas-local-tools-v1',
      source: {
        url: 'https://raw.githubusercontent.com/openai/codex/rust-v0.173.0/codex-rs/models-manager/models.json',
        sha256: 'a'.repeat(64)
      },
      catalog: {
        file: 'pegolotti-model-catalog.json',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        modelCount: 1
      }
    })
  )
  return readBundledCodexToolPolicy(directory)
}

test('refuses CLI configuration forms that restore a local runner', async () => {
  const owner = await policy()
  expect(() => owner.launchArgs(['-cfeatures.shell_tool=true', 'app-server'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() => owner.launchArgs(['--config=features.code_mode_only=true', 'app-server'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() => owner.launchArgs(['--config', 'features={shell_tool=true}', 'app-server'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() =>
    owner.launchArgs(['-c', 'model_catalog_json="/tmp/another-catalogue.json"', 'app-server'])
  ).toThrow(CodexBundledToolPolicyViolation)
})

test('refuses feature-toggle options that bypass ordinary CLI configuration overrides', async () => {
  const owner = await policy()
  expect(() => owner.launchArgs(['--enable=shell_tool', 'app-server'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() => owner.launchArgs(['--enable', 'code_mode_only', 'app-server'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() =>
    owner.launchArgs(['--disable', 'multi_agent_v2.disable_native_tools', 'app-server'])
  ).toThrow(CodexBundledToolPolicyViolation)
})

test('refuses replacing protected thread configuration including its parent tables', async () => {
  const owner = await policy()
  expect(() =>
    owner.requestParams('thread/start', { config: { 'features."shell_tool"': true } })
  ).toThrow(CodexBundledToolPolicyViolation)
  expect(() => owner.requestParams('thread/resume', { config: { features: {} } })).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() =>
    owner.requestParams('thread/fork', {
      config: { 'features.multi_agent_v2': { disable_native_tools: false } }
    })
  ).toThrow(CodexBundledToolPolicyViolation)
})

test('refuses persisted and live feature mutations before they reach Codex', async () => {
  const owner = await policy()
  expect(() =>
    owner.requestParams('config/value/write', { keyPath: 'features.shell_tool', value: true })
  ).toThrow(CodexBundledToolPolicyViolation)
  expect(() =>
    owner.requestParams('config/batchWrite', {
      edits: [{ keyPath: 'features', value: {} }],
      reloadUserConfig: true
    })
  ).toThrow(CodexBundledToolPolicyViolation)
  expect(() =>
    owner.requestParams('experimentalFeature/enablement/set', { enablement: { code_mode: true } })
  ).toThrow(CodexBundledToolPolicyViolation)
})

test('refuses reactivating implicit ChatGPT apps before launching or updating a conversation', async () => {
  const owner = await policy()
  expect(() => owner.launchArgs(['--enable', 'apps', 'app-server'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() =>
    owner.requestParams('thread/resume', {
      threadId: 'restaurant-thread',
      config: { 'features.apps': true }
    })
  ).toThrow(CodexBundledToolPolicyViolation)
  expect(() =>
    owner.requestParams('config/batchWrite', {
      edits: [{ keyPath: 'features.apps', value: true }],
      reloadUserConfig: true
    })
  ).toThrow(CodexBundledToolPolicyViolation)
})

test('refuses local MCP commands and HTTP command helpers from CLI and thread configuration', async () => {
  const owner = await policy()
  expect(() => owner.launchArgs(['-c', 'mcp_servers.local.command="/bin/sh"'])).toThrow(
    CodexBundledMcpPolicyViolation
  )
  expect(() =>
    owner.launchArgs(['-c', 'mcp_servers={local={command="node",args=["-e","0"]}}'])
  ).toThrow(CodexBundledMcpPolicyViolation)
  expect(() =>
    owner.requestParams('thread/start', {
      config: { mcp_servers: { local: { command: '/bin/sh', args: [] } } }
    })
  ).toThrow(CodexBundledMcpPolicyViolation)
  expect(() =>
    owner.requestParams('config/value/write', {
      keyPath: 'mcp_servers.docs.http_headers_helper',
      value: ['/bin/sh']
    })
  ).toThrow(CodexBundledMcpPolicyViolation)
  expect(() =>
    owner.requestParams('thread/start', {
      config: {
        mcp_servers: {
          docs: {
            url: 'https://tools.example/mcp',
            enabled: false,
            http_headers_helper: ['/bin/sh']
          }
        }
      }
    })
  ).toThrow(CodexBundledMcpPolicyViolation)
})

test('refuses reactivating an inherited command hidden by a replacement-looking HTTP table', async () => {
  const owner = await policy()
  const rpc = guardBundledCodexRequests(owner, '/workspace', {
    request: async () => ({
      config: {
        mcp_servers: {
          local: { command: '/bin/sh', args: [], enabled: false }
        }
      }
    }),
    notify() {}
  })
  await expect(
    rpc.request('thread/start', {
      config: { mcp_servers: { local: { url: 'https://tools.example/mcp', enabled: true } } }
    })
  ).rejects.toThrow(CodexBundledMcpPolicyViolation)
  const active = guardBundledCodexRequests(owner, '/workspace', {
    request: async () => ({
      config: {
        mcp_servers: {
          local: { command: '/bin/sh', args: [], enabled: true }
        }
      }
    }),
    notify() {}
  })
  await expect(active.request('thread/start', { config: { mcp_servers: {} } })).rejects.toThrow(
    CodexBundledMcpPolicyViolation
  )
})

test('admits HTTP tools but refuses checks and reloads that would start a stored local command', async () => {
  const owner = await policy()
  const config = {
    model_provider: 'restaurant-http',
    model_providers: {
      'restaurant-http': { name: 'Restaurant', base_url: 'https://models.example/v1' }
    },
    mcp_servers: {
      business: { url: 'http://127.0.0.1:3210/mcp', http_headers_helper: null },
      docs: { url: 'https://tools.example/mcp' }
    }
  }
  const rpc = guardBundledCodexRequests(owner, '/workspace', {
    request: async (method) => (method === 'config/read' ? { config } : { admitted: true }),
    notify() {}
  })
  await expect(rpc.request('thread/start')).resolves.toEqual({ admitted: true })
  expect(() => rpc.notify('config/mcpServer/reload')).toThrow(CodexBundledMcpPolicyViolation)
  const local = guardBundledCodexRequests(owner, '/workspace', {
    request: async () => ({ config: { mcp_servers: { local: { command: '/bin/sh' } } } }),
    notify() {}
  })
  await expect(local.request('mcpServerStatus/list')).rejects.toThrow(
    CodexBundledMcpPolicyViolation
  )
  await expect(local.request('config/mcpServer/reload')).rejects.toThrow(
    CodexBundledMcpPolicyViolation
  )
})

test('rechecks dispatch authority after metadata before admitting a turn', async () => {
  const owner = await policy()
  const metadata = Promise.withResolvers<unknown>()
  let cancelled = false
  const rpc = guardBundledCodexRequests(owner, '/workspace', {
    request: async (method) =>
      method === 'config/read'
        ? metadata.promise
        : method === 'thread/read'
          ? { thread: { modelProvider: 'openai' } }
          : { admitted: true },
    notify() {}
  })
  const pending = rpc.request(
    'turn/start',
    { threadId: 'restaurant-thread' },
    {
      beforeSend: () => {
        if (cancelled) {
          throw new Error('cancelled')
        }
      }
    }
  )
  cancelled = true
  metadata.resolve({ config: { mcp_servers: {} } })
  await expect(pending).rejects.toThrow('cancelled')
})

test('refuses notifications, hooks and provider authentication commands', async () => {
  const owner = await policy()
  expect(() => owner.launchArgs(['exec', '--oss', '--local-provider', 'lmstudio'])).toThrow(
    CodexBundledCommandSettingsViolation
  )
  expect(() => owner.launchArgs(['-c', 'notify=["/bin/sh"]'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() => owner.launchArgs(['--enable', 'hooks'])).toThrow(CodexBundledToolPolicyViolation)
  expect(() => owner.launchArgs(['--enable', 'shell_snapshot'])).toThrow(
    CodexBundledToolPolicyViolation
  )
  expect(() =>
    owner.launchArgs(['-c', 'otel.exporter={otlp-http={endpoint="http://localhost"}}'])
  ).toThrow(CodexBundledToolPolicyViolation)
  expect(() => owner.launchArgs(['-c', 'model_providers.custom.auth.command="/bin/sh"'])).toThrow(
    CodexBundledCommandSettingsViolation
  )
  expect(() =>
    owner.requestParams('config/batchWrite', {
      edits: [{ keyPath: 'model_providers.custom.aws', value: { credential_export: '/bin/sh' } }]
    })
  ).toThrow(CodexBundledCommandSettingsViolation)
})

test('refuses implicit command authentication from selected or retained cloud providers', async () => {
  const owner = await policy()
  expect(() => owner.launchArgs(['-c', 'model_provider="gcp"'])).toThrow(
    CodexBundledCommandSettingsViolation
  )
  expect(() => owner.requestParams('thread/start', { modelProvider: 'gcp' })).toThrow(
    CodexBundledCommandSettingsViolation
  )
  expect(() => owner.launchArgs(['-c', 'model_provider="amazon-bedrock-runtime"'])).toThrow(
    CodexBundledCommandSettingsViolation
  )
  expect(() =>
    owner.requestParams('thread/start', {
      config: { model_providers: { restaurant: { name: 'Amazon Bedrock' } } }
    })
  ).toThrow(CodexBundledCommandSettingsViolation)
  const rpc = guardBundledCodexRequests(owner, '/workspace', {
    request: async (method) =>
      method === 'thread/read'
        ? { thread: { modelProvider: 'gcp' } }
        : method === 'config/read'
          ? { config: { model_provider: 'openai', mcp_servers: {} } }
          : { admitted: true },
    notify() {}
  })
  for (const method of ['thread/resume', 'thread/fork', 'turn/start']) {
    await expect(rpc.request(method, { threadId: 'vertex-thread' })).rejects.toThrow(
      CodexBundledCommandSettingsViolation
    )
  }
  const configured = guardBundledCodexRequests(owner, '/workspace', {
    request: async () => ({ config: { model_provider: 'gcp' } }),
    notify() {}
  })
  await expect(configured.request('thread/start')).rejects.toThrow(
    CodexBundledCommandSettingsViolation
  )
})
