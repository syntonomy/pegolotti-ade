#!/usr/bin/env node

import { resolve } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { resolvePnpmCliInvocation } from '../../tool-invocation/pnpm-cli-invocation.mjs'
import { readWindowsReleaseSigningOptions } from './windows-release-credentials.cjs'

try {
  readWindowsReleaseSigningOptions()
  if (process.platform !== 'win32') {
    throw new Error('Build signed Windows releases on a Windows runner.')
  }
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const args = process.argv.slice(2)
const packageOnly = args[0] === '--package-only'
if (packageOnly) {
  args.shift()
}
const { command, prefixArgs } = resolvePnpmCliInvocation()
const cwd = resolve(import.meta.dirname, '../../../..')
const env = { ...process.env, PEGOLOTTI_WINDOWS_RELEASE: '1' }

function run(args) {
  const result = runProcessSync({
    program: command,
    args: [...prefixArgs, ...args],
    cwd,
    env,
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0) {
    process.exit(result.code ?? 1)
  }
}

if (!packageOnly) {
  for (const script of ['build:desktop', 'build:native', 'ensure:electron-runtime']) {
    run(['run', script])
  }
}
run([
  'exec',
  'electron-builder',
  '--config',
  'config/electron-builder.config.cjs',
  '--win',
  'nsis',
  '--publish',
  'never',
  ...args
])
