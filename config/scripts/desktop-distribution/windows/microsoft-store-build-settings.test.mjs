import { expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { readMicrosoftStoreBuildSettings } from './microsoft-store-build-settings.cjs'

const identity = {
  PEGOLOTTI_MS_STORE_IDENTITY_NAME: '12345.SyntonomyPegolotti',
  PEGOLOTTI_MS_STORE_PUBLISHER: 'CN=11111111-2222-3333-4444-555555555555',
  PEGOLOTTI_MS_STORE_PUBLISHER_DISPLAY_NAME: 'Syntonomy'
}

it('refuses to infer a Store identity from the direct distribution product', () => {
  expect(() => readMicrosoftStoreBuildSettings({}, '2.7.9')).toThrow(
    'PEGOLOTTI_MS_STORE_IDENTITY_NAME, PEGOLOTTI_MS_STORE_PUBLISHER, PEGOLOTTI_MS_STORE_PUBLISHER_DISPLAY_NAME'
  )
})

it('keeps the Store reserved revision at zero even when a CI build number exists', () => {
  const settings = readMicrosoftStoreBuildSettings({ ...identity, BUILD_NUMBER: '8632' }, '2.7.9')
  expect(settings.packageVersion).toBe('2.7.9.0')
  expect(settings.applicationVersion).toBe('2.7.9')
})

it('rejects prereleases, nonzero reserved revisions and overflowing versions', () => {
  for (const version of ['2.7.9-beta.1', '0.7.9.0', '2.7.9.1', '2.65536.9.0']) {
    expect(() =>
      readMicrosoftStoreBuildSettings({ ...identity, PEGOLOTTI_MS_STORE_VERSION: version }, '2.7.9')
    ).toThrow()
  }
})

it('rejects identity values that would corrupt the generated package manifest', () => {
  expect(() =>
    readMicrosoftStoreBuildSettings(
      { ...identity, PEGOLOTTI_MS_STORE_PUBLISHER: "CN=publisher' invalid='true" },
      '2.7.9'
    )
  ).toThrow('exact Partner Center Publisher')
})

it('rejects inherited Mac signing modes before loading the Store packager', () => {
  const result = spawnSync(
    process.execPath,
    ['-e', 'require("./config/electron-builder.microsoft-store.cjs")'],
    {
      cwd: resolve(import.meta.dirname, '../../../..'),
      env: {
        ...process.env,
        PEGOLOTTI_DISTRIBUTION: 'microsoft-store',
        ORCA_MAC_HOURLY: '1'
      },
      encoding: 'utf8',
      windowsHide: true
    }
  )
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('conflicting distribution modes')
})
