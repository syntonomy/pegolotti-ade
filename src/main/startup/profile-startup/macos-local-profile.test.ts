import { expect, it, vi } from 'vitest'
import { configureMacLocalProfilePath } from './macos-local-profile'

vi.mock('../../../shared/distribution/desktop-product', () => ({
  default: { name: 'Pegolotti ADE Direct', profileDirectoryName: 'Pegolotti ADE' }
}))

function host(version = '1.4.270', explicitUserData = false) {
  return {
    getVersion: () => version,
    getPath: () => '/Users/fixture/Library/Application Support',
    commandLine: { hasSwitch: () => explicitUserData },
    setPath: vi.fn()
  }
}

it('keeps the existing Direct profile after changing the application name', () => {
  const app = host()
  configureMacLocalProfilePath(app, {
    platform: 'darwin',
    channel: 'direct',
    env: { PEGOLOTTI_LOCAL_USER_DATA_PATH: '/tmp/local-only' }
  })
  expect(app.setPath.mock.calls).toEqual([
    ['userData', '/Users/fixture/Library/Application Support/Pegolotti ADE']
  ])
})

it('keeps a local build override ahead of the historical default', () => {
  const app = host('1.4.270-local.fixture')
  configureMacLocalProfilePath(app, {
    platform: 'darwin',
    channel: 'direct',
    env: { PEGOLOTTI_LOCAL_USER_DATA_PATH: '/tmp/chosen-direct-profile' }
  })
  expect(app.setPath.mock.calls).toEqual([['userData', '/tmp/chosen-direct-profile']])
})

it('leaves an explicit user-data-dir in control even when a local override exists', () => {
  const app = host('1.4.270-local.fixture', true)
  configureMacLocalProfilePath(app, {
    platform: 'darwin',
    channel: 'direct',
    env: { PEGOLOTTI_LOCAL_USER_DATA_PATH: '/tmp/chosen-direct-profile' }
  })
  expect(app.setPath.mock.calls).toEqual([])
})

it('rejects a relative local override before changing the profile', () => {
  const app = host('1.4.270-local.fixture')
  expect(() =>
    configureMacLocalProfilePath(app, {
      platform: 'darwin',
      channel: 'direct',
      env: { PEGOLOTTI_LOCAL_USER_DATA_PATH: 'relative-profile' }
    })
  ).toThrow()
  expect(app.setPath.mock.calls).toEqual([])
})

it.each([
  ['darwin', 'mac-app-store'],
  ['win32', 'microsoft-store'],
  ['win32', 'direct'],
  ['linux', 'direct']
] as const)('leaves the %s/%s profile unchanged', (platform, channel) => {
  const app = host('1.4.270-local.fixture')
  configureMacLocalProfilePath(app, {
    platform,
    channel,
    env: { PEGOLOTTI_LOCAL_USER_DATA_PATH: '/tmp/chosen-direct-profile' }
  })
  expect(app.setPath.mock.calls).toEqual([])
})
