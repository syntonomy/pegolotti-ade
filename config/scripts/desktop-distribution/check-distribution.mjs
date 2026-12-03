#!/usr/bin/env node

import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { runProcessSync } from '@orca/process-host'
import { resolvePnpmCliInvocation } from '../tool-invocation/pnpm-cli-invocation.mjs'

const root = resolve(import.meta.dirname, '../../..')
const { command, prefixArgs } = resolvePnpmCliInvocation()
const contractTests = [
  'config/scripts/preflight/distribution-regression-check.test.mjs',
  'config/scripts/desktop-distribution/distribution-build.test.mjs',
  'config/scripts/desktop-distribution/pegolotti-release-artifacts.test.mjs',
  'config/scripts/desktop-distribution/macos',
  'config/scripts/desktop-distribution/windows',
  'config/scripts/desktop-distribution/linux',
  'config/scripts/desktop-distribution/nsis',
  'config/scripts/desktop-distribution/runtime-verification/electron-builder-config.test.mjs',
  'config/scripts/desktop-distribution/runtime-verification/electron-builder-runtime-resources.test.mjs',
  'config/scripts/desktop-distribution/runtime-verification/verify-packaged-mobile-web-bundle.test.mjs',
  'config/scripts/desktop-distribution/runtime-verification/packaged-node-pty-prebuild-prune.test.mjs',
  'src/main/updater',
  'src/main/node-runtime/bundled-node-runtime.test.ts',
  'src/main/codex/managed-runtime/codex-bundled-runtime.test.ts',
  'src/main/filesystem/macos-security-scoped-bookmarks.test.ts',
  'src/main/startup/open-routing/desktop-protocol.test.ts'
]

for (const path of contractTests) {
  if (!existsSync(resolve(root, path))) {
    throw new Error(`Missing distribution verification input: ${path}`)
  }
}

for (const args of [
  ['run', 'tc'],
  ['test', ...contractTests, '--maxWorkers=2']
]) {
  const result = runProcessSync({
    program: command,
    args: [...prefixArgs, ...args],
    cwd: root,
    env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' },
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    process.exitCode = result.code || 1
    break
  }
}
