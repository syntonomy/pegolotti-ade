import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultUserDataPath, getPlatformUserDataPath } from './metadata'

const product = vi.hoisted(() => {
  const identity: { name: string; profileDirectoryName?: string } = {
    name: 'Pegolotti ADE Direct',
    profileDirectoryName: 'Pegolotti ADE'
  }
  return identity
})

vi.mock('../../../shared/distribution/desktop-product', () => ({ default: product }))

beforeEach(() => {
  product.profileDirectoryName = 'Pegolotti ADE'
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('CLI profile location', () => {
  it('keeps the existing macOS profile when the application is renamed', () => {
    expect(getPlatformUserDataPath('darwin', '/Users/example').replaceAll('\\', '/')).toBe(
      '/Users/example/Library/Application Support/Pegolotti ADE'
    )
  })

  it('uses the macOS application name when no profile directory is configured', () => {
    product.profileDirectoryName = undefined

    expect(getPlatformUserDataPath('darwin', '/Users/example').replaceAll('\\', '/')).toBe(
      '/Users/example/Library/Application Support/Pegolotti ADE Direct'
    )
  })

  it('keeps the Windows profile under the application name', () => {
    vi.stubEnv('APPDATA', 'C:\\Users\\example\\AppData\\Roaming')

    expect(getPlatformUserDataPath('win32', '/Users/example').replaceAll('\\', '/')).toBe(
      'C:/Users/example/AppData/Roaming/Pegolotti ADE Direct'
    )
  })

  it('keeps the Linux profile under the configured application directory', () => {
    vi.stubEnv('XDG_CONFIG_HOME', '/example/config')

    expect(getPlatformUserDataPath('linux', '/home/example').replaceAll('\\', '/')).toBe(
      '/example/config/Pegolotti ADE Direct'
    )
  })

  it('uses the explicit CLI profile before the platform default', () => {
    vi.stubEnv('ORCA_USER_DATA_PATH', '/example/explicit-profile')

    expect(getDefaultUserDataPath('darwin', '/Users/example')).toBe('/example/explicit-profile')
  })
})
