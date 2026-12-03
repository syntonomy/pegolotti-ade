import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import {
  CodexBundledToolPolicyViolation,
  readBundledCodexToolPolicy
} from './codex-bundled-tool-policy'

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
