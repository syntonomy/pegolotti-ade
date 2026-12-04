import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import { runProcessSync } from '@orca/process-host'

const require = createRequire(import.meta.url)
const configPath = require.resolve('../../../electron-builder.mas.cjs')
const appInfoPath = require.resolve('app-builder-lib/out/appInfo.js')
const script = `
const config = require(${JSON.stringify(configPath)})
const { AppInfo } = require(${JSON.stringify(appInfoPath)})
const app = new AppInfo({
  metadata: { name: 'store-fixture', version: '2.3.4', description: 'Fixture', author: { name: 'Fixture' } },
  config,
  projectDir: process.cwd()
})
process.stdout.write(JSON.stringify({ appVersion: app.version, buildVersion: app.buildVersion }))
`

it('gives the packager a distinct Store build version and refuses a malformed override', () => {
  const env = {
    ...process.env,
    PEGOLOTTI_DISTRIBUTION: 'mac-app-store',
    APPLE_TEAM_ID: 'ABCDEFGHIJ',
    PEGOLOTTI_MAS_PROVISIONING_PROFILE: '/fixture/store.provisionprofile',
    PEGOLOTTI_MAS_APPLICATION_IDENTITY: 'fixture-certificate',
    PEGOLOTTI_MAS_CODEX_RUNTIME: '/fixture/codex',
    PEGOLOTTI_MAS_NODE_RUNTIME: '/fixture/node',
    PEGOLOTTI_MAS_BUILD_VERSION: '5.6.7'
  }
  const valid = runProcessSync({
    program: process.execPath,
    args: ['--input-type=commonjs', '-e', script],
    env,
    timeoutMs: 30_000,
    maxOutputBytes: 16_384
  })
  expect(valid.code).toBe(0)
  expect(JSON.parse(valid.stdout)).toEqual({ appVersion: '2.3.4', buildVersion: '5.6.7' })
  const malformed = runProcessSync({
    program: process.execPath,
    args: ['--input-type=commonjs', '-e', script],
    env: { ...env, PEGOLOTTI_MAS_BUILD_VERSION: '5.6.bad' },
    timeoutMs: 30_000,
    maxOutputBytes: 16_384
  })
  expect(malformed.code).toBe(1)
})
