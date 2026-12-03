#!/usr/bin/env node

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { resolvePnpmCliInvocation } from '../../tool-invocation/pnpm-cli-invocation.mjs'
import {
  MICROSOFT_STORE_PROJECT_ROOT,
  MICROSOFT_STORE_OUTPUT,
  MICROSOFT_STORE_CONFLICTING_BUILD_FLAGS,
  inspectMicrosoftStoreBuildEnvironment
} from './microsoft-store-build-settings.cjs'

try {
  if (process.argv.length > 2) {
    throw new Error('Microsoft Store builds do not accept packaging overrides.')
  }
  const report = inspectMicrosoftStoreBuildEnvironment()
  if (!report.readyForBuild) {
    throw new Error([...report.issues, ...report.buildIssues].join('\n'))
  }
  const output = join(MICROSOFT_STORE_PROJECT_ROOT, MICROSOFT_STORE_OUTPUT)
  if (existsSync(output)) {
    throw new Error(
      `Validate and clean the previous Microsoft Store output before rebuilding: ${output}`
    )
  }
  const env = {
    ...process.env,
    PEGOLOTTI_DISTRIBUTION: 'microsoft-store',
    ORCA_BACKGROUND_LAUNCH: '1',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false'
  }
  for (const name of [
    ...MICROSOFT_STORE_CONFLICTING_BUILD_FLAGS,
    'ORCA_LOCAL_BUILD_VERSION',
    'WIN_CSC_LINK',
    'WIN_CSC_KEY_PASSWORD',
    'CSC_LINK',
    'CSC_KEY_PASSWORD'
  ]) {
    delete env[name]
  }
  const { command, prefixArgs } = resolvePnpmCliInvocation()
  const run = (args) => {
    const result = runProcessSync({
      program: command,
      args: [...prefixArgs, ...args],
      cwd: MICROSOFT_STORE_PROJECT_ROOT,
      env,
      stdio: 'inherit',
      timeoutMs: null
    })
    if (result.code !== 0 || result.signal || result.timedOut) {
      throw new Error('Microsoft Store build failed; no package was published.')
    }
  }
  for (const script of ['build:desktop', 'build:native', 'ensure:electron-runtime']) {
    run(['run', script])
  }
  run([
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.microsoft-store.cjs',
    '--win',
    'appx',
    '--x64',
    '--publish',
    'never'
  ])
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
