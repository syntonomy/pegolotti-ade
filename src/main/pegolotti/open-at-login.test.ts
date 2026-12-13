import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {} }))

import { readOpenAtLogin, writeOpenAtLogin, type OpenAtLoginHost } from './open-at-login'

function host(overrides: Partial<OpenAtLoginHost> = {}) {
  const files = new Map<string, string>()
  const setLoginItemSettings = vi.fn()
  const value: OpenAtLoginHost = {
    platform: 'darwin',
    channel: 'direct',
    executable: '/opt/Pegolotti ADE/pegolotti%ade',
    app: {
      isPackaged: true,
      getLoginItemSettings: () => ({
        openAtLogin: false,
        status: 'requires-approval',
        executableWillLaunchAtLogin: false
      }),
      setLoginItemSettings,
      getPath: () => '/home/owner/.config'
    },
    files: {
      read: async (path) => files.get(path) ?? null,
      write: async (path, content) => void files.set(path, content),
      remove: async (path) => void files.delete(path)
    },
    ...overrides
  }
  return { value, files, setLoginItemSettings }
}

describe('open at login', () => {
  it('reports a macOS registration waiting in Login Items', async () => {
    const { value, setLoginItemSettings } = host()
    expect(await writeOpenAtLogin(true, value)).toBe('requires-approval')
    expect(setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
  })

  it('never registers from the Microsoft Store package or a dev run', async () => {
    const store = host({ platform: 'win32', channel: 'microsoft-store' })
    expect(await writeOpenAtLogin(true, store.value)).toBe('unsupported')
    const dev = host()
    dev.value.app.isPackaged = false
    expect(await readOpenAtLogin(dev.value)).toBe('unsupported')
    expect(store.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('reports a Windows Run key switched off in Startup apps as disabled', async () => {
    const { value } = host({ platform: 'win32' })
    value.app.getLoginItemSettings = () => ({
      openAtLogin: true,
      status: 'enabled',
      executableWillLaunchAtLogin: false
    })
    expect(await readOpenAtLogin(value)).toBe('disabled')
  })

  it('writes and removes a Linux autostart entry that opens in the background', async () => {
    const { value, files } = host({ platform: 'linux' })
    expect(await writeOpenAtLogin(true, value)).toBe('enabled')
    expect(files.get('/home/owner/.config/autostart/pegolotti-ade.desktop')).toContain(
      'Exec="/opt/Pegolotti ADE/pegolotti%%ade" --orca-background-open\n'
    )
    expect(await writeOpenAtLogin(false, value)).toBe('disabled')
    expect(files.size).toBe(0)
  })
})
