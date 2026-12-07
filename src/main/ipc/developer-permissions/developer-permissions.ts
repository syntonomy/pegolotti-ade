import { basename, dirname } from 'node:path'
import { app, ipcMain, shell, systemPreferences } from 'electron'
import { getMacosFullDiskAccessStatus } from '../../macos-permissions/macos-full-disk-access-status'
import { getTerminalHostsFullDiskAccessStatus } from '../../daemon/permissions/daemon-full-disk-access-status'
import { testLocalNetworkConnection } from './local-network-connection-test'
import {
  triggerAppleEventsPrompt,
  triggerLocalNetworkPrompt,
  triggerScreenCapturePrompt
} from './macos-permission-prompts'
import type {
  DeveloperPermissionId,
  DeveloperPermissionRequestResult,
  DeveloperPermissionState,
  DeveloperPermissionStatus
} from '../../../shared/app-lifecycle/permissions/developer-permissions-types'

const PRIVACY_PANE_URLS: Partial<Record<DeveloperPermissionId, string>> = {
  camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  'full-disk-access': 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  'files-and-folders':
    'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
  'local-network':
    'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_LocalNetwork',
  bluetooth: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth'
}

const DEVELOPER_PERMISSION_IDS: DeveloperPermissionId[] = [
  'microphone',
  'camera',
  'screen',
  'accessibility',
  'full-disk-access',
  'automation',
  'local-network',
  'usb',
  'bluetooth'
]
const promptedPermissions = new Set<DeveloperPermissionId>()
const pendingPermissionRequests = new Map<
  DeveloperPermissionId,
  Promise<DeveloperPermissionRequestResult>
>()

function unsupportedOffMac(): DeveloperPermissionStatus | null {
  return process.platform === 'darwin' ? null : 'unsupported'
}

function getMediaStatus(mediaType: 'microphone' | 'camera' | 'screen'): DeveloperPermissionStatus {
  const unsupported = unsupportedOffMac()
  if (unsupported) {
    return unsupported
  }
  try {
    return systemPreferences.getMediaAccessStatus(mediaType)
  } catch {
    return 'unknown'
  }
}

function getAccessibilityStatus(): DeveloperPermissionStatus {
  const unsupported = unsupportedOffMac()
  if (unsupported) {
    return unsupported
  }
  return systemPreferences.isTrustedAccessibilityClient(false) ? 'granted' : 'unknown'
}

async function openPrivacyPane(id: DeveloperPermissionId): Promise<boolean> {
  if (process.platform !== 'darwin') {
    return false
  }
  if (id === 'full-disk-access' && app.isPackaged) {
    const contents = dirname(dirname(app.getPath('exe')))
    const bundle = dirname(contents)
    if (basename(contents) === 'Contents' && bundle.endsWith('.app')) {
      shell.showItemInFolder(bundle)
    }
  }
  const url = PRIVACY_PANE_URLS[id]
  if (!url) {
    await shell.openExternal(
      'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension'
    )
    return true
  }
  await shell.openExternal(url)
  return true
}

async function getPermissionState(id: DeveloperPermissionId): Promise<DeveloperPermissionState> {
  switch (id) {
    case 'microphone':
    case 'camera':
    case 'screen':
      return { id, status: getMediaStatus(id) }
    case 'accessibility':
      return { id, status: getAccessibilityStatus() }
    case 'full-disk-access':
      return {
        id,
        status: await getMacosFullDiskAccessStatus(),
        ...(process.platform === 'darwin'
          ? { terminalHostStatus: await getTerminalHostsFullDiskAccessStatus() }
          : {})
      }
    // macOS exposes no per-app Files-and-Folders status; callers open its settings pane.
    case 'files-and-folders':
    case 'automation':
    case 'local-network':
      return { id, status: unsupportedOffMac() ?? 'unknown' }
    case 'usb':
    case 'bluetooth':
      return { id, status: unsupportedOffMac() ?? 'ready' }
  }
}

function requestPermission(id: DeveloperPermissionId): Promise<DeveloperPermissionRequestResult> {
  const pending = pendingPermissionRequests.get(id)
  if (pending) {
    return pending
  }
  const request = performPermissionRequest(id).finally(() => {
    if (pendingPermissionRequests.get(id) === request) {
      pendingPermissionRequests.delete(id)
    }
  })
  pendingPermissionRequests.set(id, request)
  return request
}

async function performPermissionRequest(
  id: DeveloperPermissionId
): Promise<DeveloperPermissionRequestResult> {
  if (process.platform !== 'darwin') {
    return { id, status: 'unsupported', openedSystemSettings: false }
  }

  if (id === 'microphone' || id === 'camera') {
    const status = getMediaStatus(id)
    if (status === 'granted') {
      return { id, status, openedSystemSettings: false }
    }
    if (
      status === 'denied' ||
      status === 'restricted' ||
      (status === 'unknown' && promptedPermissions.has(id))
    ) {
      await openPrivacyPane(id)
      return { id, status, openedSystemSettings: true }
    }
    promptedPermissions.add(id)
    const granted = await systemPreferences.askForMediaAccess(id)
    return {
      id,
      status: granted ? 'granted' : getMediaStatus(id),
      openedSystemSettings: false
    }
  }

  if (id === 'accessibility') {
    const status = getAccessibilityStatus()
    if (status === 'granted') {
      return { id, status, openedSystemSettings: false }
    }
    if (!promptedPermissions.has(id)) {
      promptedPermissions.add(id)
      const granted = systemPreferences.isTrustedAccessibilityClient(true)
      return {
        id,
        status: granted ? 'granted' : getAccessibilityStatus(),
        openedSystemSettings: false
      }
    }
  }

  if (id === 'screen') {
    const status = getMediaStatus('screen')
    if (status === 'granted') {
      return { id, status, openedSystemSettings: false }
    }
    if (!promptedPermissions.has(id)) {
      promptedPermissions.add(id)
      await triggerScreenCapturePrompt()
      return { id, status: getMediaStatus('screen'), openedSystemSettings: false }
    }
  }

  if ((id === 'automation' || id === 'local-network') && !promptedPermissions.has(id)) {
    promptedPermissions.add(id)
    await (id === 'automation' ? triggerAppleEventsPrompt() : triggerLocalNetworkPrompt())
    return { id, status: 'unknown', openedSystemSettings: false }
  }

  const status = await getPermissionState(id)
  if (status.status === 'granted') {
    return { id, status: status.status, openedSystemSettings: false }
  }
  await openPrivacyPane(id)
  return { id, status: (await getPermissionState(id)).status, openedSystemSettings: true }
}

export function registerDeveloperPermissionHandlers(): void {
  ipcMain.handle(
    'developerPermissions:getStatus',
    async (): Promise<DeveloperPermissionState[]> => {
      return Promise.all(DEVELOPER_PERMISSION_IDS.map(getPermissionState))
    }
  )

  ipcMain.handle(
    'developerPermissions:request',
    async (
      _event,
      args: { id: DeveloperPermissionId }
    ): Promise<DeveloperPermissionRequestResult> => {
      if (!DEVELOPER_PERMISSION_IDS.includes(args.id)) {
        return { id: args.id, status: 'unsupported', openedSystemSettings: false }
      }
      return requestPermission(args.id)
    }
  )

  ipcMain.handle(
    'developerPermissions:openSettings',
    async (_event, args: { id: DeveloperPermissionId }): Promise<void> => {
      await openPrivacyPane(args.id)
    }
  )

  ipcMain.handle('developerPermissions:testLocalNetworkConnection', async (_event, args: unknown) =>
    testLocalNetworkConnection(
      args && typeof args === 'object' ? (args as { host?: unknown; port?: unknown }) : {}
    )
  )
}
