import { beforeEach, afterEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => {
  const effects: string[] = []
  const media: Record<string, string> = {
    screen: 'denied',
    camera: 'not-determined',
    microphone: 'not-determined'
  }
  return { handlers: new Map<string, (...args: unknown[]) => unknown>(), effects, media }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => '/Applications/Pegolotti ADE.app/Contents/MacOS/Pegolotti ADE Direct'
  },
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      native.handlers.set(name, handler)
  },
  shell: {
    openExternal: async () => {
      native.effects.push('settings')
    },
    showItemInFolder: (path: string) => {
      native.effects.push(`reveal:${path}`)
    }
  },
  systemPreferences: {
    getMediaAccessStatus: (id: string) => native.media[id],
    isTrustedAccessibilityClient: (prompt: boolean) => {
      if (prompt) {
        native.effects.push('accessibility-prompt')
      }
      return false
    },
    askForMediaAccess: async (id: string) => {
      native.effects.push('media-prompt')
      native.media[id] = 'denied'
      return false
    }
  }
}))
vi.mock('./macos-permission-prompts', () => ({
  triggerScreenCapturePrompt: async () => {
    native.effects.push('screen-prompt')
  },
  triggerAppleEventsPrompt: async () => {
    native.effects.push('automation-prompt')
  },
  triggerLocalNetworkPrompt: async () => {
    native.effects.push('network-prompt')
  }
}))
vi.mock('../../macos-permissions/macos-full-disk-access-status', () => ({
  getMacosFullDiskAccessStatus: async () => 'denied'
}))
vi.mock('../../daemon/permissions/daemon-full-disk-access-status', () => ({
  getTerminalHostsFullDiskAccessStatus: async () => 'unknown'
}))

beforeEach(async () => {
  vi.resetModules()
  native.handlers.clear()
  native.effects.length = 0
  native.media.screen = 'denied'
  native.media.camera = 'not-determined'
  native.media.microphone = 'not-determined'
  vi.stubGlobal('process', { ...process, platform: 'darwin' })
  const { registerDeveloperPermissionHandlers } = await import('./developer-permissions')
  registerDeveloperPermissionHandlers()
})

afterEach(() => vi.unstubAllGlobals())

function request(id: string) {
  return native.handlers.get('developerPermissions:request')?.({}, { id })
}

it('requests screen and accessibility access before navigating away from their first prompts', async () => {
  expect(await request('screen')).toEqual({
    id: 'screen',
    status: 'denied',
    openedSystemSettings: false
  })
  expect(await request('accessibility')).toEqual({
    id: 'accessibility',
    status: 'unknown',
    openedSystemSettings: false
  })
  expect(native.effects).toEqual(['screen-prompt', 'accessibility-prompt'])

  expect(await request('screen')).toEqual({
    id: 'screen',
    status: 'denied',
    openedSystemSettings: true
  })
  expect(await request('accessibility')).toEqual({
    id: 'accessibility',
    status: 'unknown',
    openedSystemSettings: true
  })
  expect(native.effects).toEqual(['screen-prompt', 'accessibility-prompt', 'settings', 'settings'])
})

it('preserves a declined media decision until the person requests help again', async () => {
  expect(await request('camera')).toEqual({
    id: 'camera',
    status: 'denied',
    openedSystemSettings: false
  })
  expect(native.effects).toEqual(['media-prompt'])
  expect(await request('camera')).toEqual({
    id: 'camera',
    status: 'denied',
    openedSystemSettings: true
  })
  expect(native.effects).toEqual(['media-prompt', 'settings'])
})

it('reveals the installed application for manual Full Disk Access without claiming it was granted', async () => {
  expect(await request('full-disk-access')).toEqual({
    id: 'full-disk-access',
    status: 'denied',
    openedSystemSettings: true
  })
  expect(native.effects).toEqual(['reveal:/Applications/Pegolotti ADE.app', 'settings'])
})

it('leaves other platforms untouched', async () => {
  vi.stubGlobal('process', { ...process, platform: 'win32' })
  expect(await request('screen')).toEqual({
    id: 'screen',
    status: 'unsupported',
    openedSystemSettings: false
  })
  await native.handlers.get('developerPermissions:openSettings')?.({}, { id: 'full-disk-access' })
  expect(native.effects).toEqual([])
})
