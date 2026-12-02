#!/usr/bin/env node

import { runProcessSync } from '@orca/process-host'
import { isDirectInvocation } from '../../tool-invocation/script-entry-detection.mjs'
import {
  readWindowsReleaseSigningAuth,
  readWindowsReleaseSigningOptions
} from './windows-release-credentials.cjs'

export function verifyWindowsReleaseEnvironment(env = process.env) {
  readWindowsReleaseSigningOptions(env)
  const auth = readWindowsReleaseSigningAuth(env)
  if (auth.mode !== 'azure-cli') {
    return
  }
  const result = runProcessSync({
    program: process.platform === 'win32' ? 'az.cmd' : 'az',
    args: ['account', 'show', '--only-show-errors', '--output', 'json'],
    env,
    timeoutMs: 30_000,
    maxOutputBytes: 64 * 1024
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    throw new Error('Sign in to Azure CLI with the configured release identity before signing.')
  }
  let account
  try {
    account = JSON.parse(result.stdout)
  } catch {
    throw new Error('Azure CLI returned an invalid release account.')
  }
  if (
    account.id?.toLowerCase() !== auth.subscriptionId.toLowerCase() ||
    account.tenantId?.toLowerCase() !== auth.tenantId.toLowerCase() ||
    account.user?.type !== 'servicePrincipal' ||
    account.user?.name?.toLowerCase() !== auth.clientId.toLowerCase()
  ) {
    throw new Error('Azure CLI must use the configured release subscription, tenant and client ID.')
  }
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  try {
    verifyWindowsReleaseEnvironment()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
