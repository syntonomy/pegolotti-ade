import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, type LoginItemSettings, type LoginItemSettingsOptions, type Settings } from 'electron'
import { BACKGROUND_OPEN_ARG } from '../../shared/app-lifecycle/launch/background-open-argv'
import desktopProduct from '../../shared/distribution/desktop-product'
import {
  distributionChannel,
  type DistributionChannel
} from '../../shared/distribution/distribution-policy'
import type { PegolottiOpenAtLoginStatus } from '../../shared/pegolotti-background-collection'

type LoginItemApp = {
  isPackaged: boolean
  getLoginItemSettings(
    options?: LoginItemSettingsOptions
  ): Pick<LoginItemSettings, 'openAtLogin' | 'status' | 'executableWillLaunchAtLogin'>
  setLoginItemSettings(settings: Settings): void
  getPath(name: 'appData'): string
}

type LinuxAutostartFiles = {
  read(path: string): Promise<string | null>
  write(path: string, content: string): Promise<void>
  remove(path: string): Promise<void>
}

export type OpenAtLoginHost = {
  platform: NodeJS.Platform
  channel: DistributionChannel
  app: LoginItemApp
  files: LinuxAutostartFiles
  executable: string
}

const linuxAutostartFiles: LinuxAutostartFiles = {
  read: (path) => readFile(path, 'utf8').catch(() => null),
  write: async (path, content) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content, { encoding: 'utf8', mode: 0o644 })
  },
  remove: (path) => rm(path, { force: true })
}

function defaultHost(): OpenAtLoginHost {
  return {
    platform: process.platform,
    channel: distributionChannel,
    app,
    files: linuxAutostartFiles,
    // AppImage runs from a temporary mount; its stable path is in APPIMAGE.
    executable: process.env.APPIMAGE || process.execPath
  }
}

function supported(host: OpenAtLoginHost): boolean {
  // Dev runs would register the bare Electron binary; MSIX needs a manifest StartupTask instead of the Run key.
  return (
    host.app.isPackaged &&
    host.channel !== 'microsoft-store' &&
    ['darwin', 'win32', 'linux'].includes(host.platform)
  )
}

function autostartPath(host: OpenAtLoginHost): string {
  return join(host.app.getPath('appData'), 'autostart', `${desktopProduct.packageName}.desktop`)
}

// Desktop Entry spec: quote-escape the argument, then string-escape backslashes and field-code percents.
function desktopExec(path: string): string {
  const quoted = `"${path.replace(/["`$\\]/g, '\\$&')}"`
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')
}

function windowsLoginItem(host: OpenAtLoginHost) {
  return { path: host.executable, args: [BACKGROUND_OPEN_ARG] }
}

export function linuxAutostartEntry(executable: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${desktopProduct.displayName}`,
    `Exec=${desktopExec(executable)} ${BACKGROUND_OPEN_ARG}`,
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n')
}

export async function readOpenAtLogin(
  host: OpenAtLoginHost = defaultHost()
): Promise<PegolottiOpenAtLoginStatus> {
  if (!supported(host)) {
    return 'unsupported'
  }
  if (host.platform === 'linux') {
    return (await host.files.read(autostartPath(host))) ? 'enabled' : 'disabled'
  }
  // Windows matches the Run key by path and arguments, so read with the ones written.
  const settings = host.app.getLoginItemSettings(
    host.platform === 'win32' ? windowsLoginItem(host) : undefined
  )
  if (host.platform === 'darwin' && settings.status === 'requires-approval') {
    return 'requires-approval'
  }
  if (host.platform === 'win32') {
    // The Run key can stay while Startup apps (StartupApproved) has switched it off.
    return settings.openAtLogin && settings.executableWillLaunchAtLogin ? 'enabled' : 'disabled'
  }
  return settings.openAtLogin || settings.status === 'enabled' ? 'enabled' : 'disabled'
}

export async function writeOpenAtLogin(
  enabled: boolean,
  host: OpenAtLoginHost = defaultHost()
): Promise<PegolottiOpenAtLoginStatus> {
  if (!supported(host)) {
    return 'unsupported'
  }
  if (host.platform === 'linux') {
    const path = autostartPath(host)
    await (enabled
      ? host.files.write(path, linuxAutostartEntry(host.executable))
      : host.files.remove(path))
  } else if (host.platform === 'win32') {
    // The background argument opens the window without taking the foreground at sign-in.
    host.app.setLoginItemSettings({ openAtLogin: enabled, ...windowsLoginItem(host) })
  } else {
    // SMAppService main-app registration also works inside the Mac App Store sandbox.
    host.app.setLoginItemSettings({ openAtLogin: enabled })
  }
  return readOpenAtLogin(host)
}
