import { parseWindowsCommandLine } from '@orca/process-host/windows-command-line'
import { app } from 'electron'
import { link, lstat, readdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import desktopProduct from '../../shared/distribution/desktop-product'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'
import { loadWindowsNativeRegistry, WINDOWS_REG_SZ } from '../windows/windows-native-registry'
import { readWindowsProcessTableFresh } from '../windows/windows-process-table'

async function anotherInstalledInstance(executable: string): Promise<boolean> {
  const expected = basename(executable).toLowerCase()
  const processes = await readWindowsProcessTableFresh()
  return processes.some((row) => {
    if (row.pid === process.pid || row.name.toLowerCase() !== expected) {
      return false
    }
    const [program, ...argv] = parseWindowsCommandLine(row.command)
    return (
      !program ||
      ((!isAbsolute(program) || !relative(executable, program)) &&
        !argv.some((argument) => argument.startsWith('--type=')))
    )
  })
}

// NSIS can fall back to image-name matching. Reuse the relocated runtime without sharing that name.
export async function isolatedMaintenanceExecutable(source: string): Promise<string> {
  const target = join(dirname(source), 'PegolottiMaintenanceHost.exe')
  try {
    await link(source, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error
    }
  }
  const [original, linked] = await Promise.all([lstat(source), lstat(target)])
  if (
    !original.isFile() ||
    !linked.isFile() ||
    !original.ino ||
    original.dev !== linked.dev ||
    original.ino !== linked.ino
  ) {
    throw new Error('Le lanceur de récupération Windows est indisponible.')
  }
  return target
}

const fixedInstallFiles = new Set([
  'icudtl.dat',
  'license.electron.txt',
  'licenses.chromium.html',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'vk_swiftshader_icd.json',
  'chrome_crashpad_handler.exe',
  `${desktopProduct.windowsExecutable.toLowerCase()}.exe`,
  `uninstall ${desktopProduct.windowsExecutable.toLowerCase()}.exe`
])

export function registryInstallMatches(directory: string): boolean {
  const registry = loadWindowsNativeRegistry()
  const guid = desktopProduct.windowsInstallerGuid
  const installKey = `Software\\${guid}`
  const uninstallKey = `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`
  const location = registry.getRegistryKey(registry.HK.CU, installKey)?.InstallLocation
  const command = registry.getRegistryKey(registry.HK.CU, uninstallKey)?.UninstallString
  const uninstall = join(directory, `Uninstall ${desktopProduct.windowsExecutable}.exe`)
  return (
    !registry.getRegistryKey(registry.HK.LM, installKey) &&
    !registry.getRegistryKey(registry.HK.LM, uninstallKey) &&
    location?.type === WINDOWS_REG_SZ &&
    typeof location.value === 'string' &&
    isAbsolute(location.value) &&
    !relative(directory, location.value) &&
    command?.type === WINDOWS_REG_SZ &&
    typeof command.value === 'string' &&
    command.value.toLowerCase() === `"${uninstall}" /currentuser`.toLowerCase()
  )
}

export async function dedicatedInstallDirectory(): Promise<string | null> {
  const exe = process.execPath
  const directory = dirname(exe)
  const userData = await realpath(app.getPath('userData'))
  if (
    relative(await realpath(directory), directory) ||
    basename(exe).toLowerCase() !== `${desktopProduct.windowsExecutable.toLowerCase()}.exe` ||
    isDescendantOrEqualExact(userData, directory) ||
    !registryInstallMatches(directory) ||
    (await anotherInstalledInstance(exe))
  ) {
    return null
  }
  const entries = await readdir(directory, { withFileTypes: true })
  return entries.some(
    (entry) =>
      entry.isFile() &&
      entry.name.toLowerCase() === `uninstall ${desktopProduct.windowsExecutable.toLowerCase()}.exe`
  ) &&
    entries.every((entry) => {
      const name = entry.name.toLowerCase()
      return entry.isDirectory()
        ? name === 'locales' || name === 'resources'
        : entry.isFile() && (fixedInstallFiles.has(name) || /\.(?:dll|pak)$/i.test(name))
    })
    ? directory
    : null
}
