import { createHash } from 'node:crypto'
import { join, win32 as winPath } from 'node:path'
import desktopProduct from '../../../../../resources/pegolotti/product.json'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { toPosixRelative, type DaemonHostSources } from './daemon-host-manifest'

export type RelocatedDaemonHost = {
  execPath: string
  entryPath: string
}

const HOST_SUBDIR = 'daemon-host'
const observedBuilds = new Map<string, { fingerprint: string; entrySourcePath: string }>()

function observedBuildKey(sources: Pick<DaemonHostSources, 'execPath' | 'resourcesPath'>): string {
  return JSON.stringify([
    getAppEnvironment().getVersion(),
    sources.execPath,
    sources.resourcesPath,
    process.versions.electron ?? `node-${process.versions.node}`,
    process.arch
  ])
}

export function currentBuildFingerprint(
  sources: DaemonHostSources,
  sourceFingerprint: string | null
): string | null {
  const key = observedBuildKey(sources)
  if (sourceFingerprint !== null) {
    observedBuilds.set(key, {
      fingerprint: sourceFingerprint,
      entrySourcePath: sources.entrySourcePath
    })
    return sourceFingerprint
  }
  // Reuse the observed fingerprint after source removal; app version alone cannot select a build.
  const observed = observedBuilds.get(key)
  return observed?.entrySourcePath === sources.entrySourcePath ? observed.fingerprint : null
}

/** orcad is packaged plain Node; require an Electron asar root before attempting relocation. */
export function isPackagedElectronWin32(): boolean {
  const environment = getAppEnvironment()
  return (
    process.platform === 'win32' &&
    environment.isPackaged() &&
    environment.getAppPath().includes('app.asar')
  )
}

// Keep profile roots separate from legacy pruners; this profile cannot prove another profile's daemon dead.
const PROFILE_HOST_SUBDIR = 'daemon-host-profiles'

// Profiles share LOCALAPPDATA but have independent PID evidence, so each owns a separate mirror root.
function userDataProfileKey(userDataPath: string): string {
  const normalized = winPath.resolve(userDataPath).toLowerCase()
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16)
}

/** This profile's mirror root; the only tree its prune may reclaim. */
export function getDaemonHostRootDir(): string {
  const userDataPath = getAppEnvironment().getPath('userData')
  const localAppData = process.env.LOCALAPPDATA
  if (typeof localAppData === 'string' && localAppData.length > 0) {
    return join(
      localAppData,
      desktopProduct.windowsExecutable,
      PROFILE_HOST_SUBDIR,
      userDataProfileKey(userDataPath)
    )
  }
  return join(userDataPath, HOST_SUBDIR)
}

export function daemonHostSourceContext() {
  if (!isPackagedElectronWin32()) {
    return null
  }
  const resourcesPath = process.resourcesPath
  if (typeof resourcesPath !== 'string' || resourcesPath.length === 0) {
    return null
  }
  const execPath = process.execPath
  const observedEntryPath = observedBuilds.get(
    observedBuildKey({ execPath, resourcesPath })
  )?.entrySourcePath
  return { execPath, resourcesPath, observedEntryPath }
}

export function daemonHostSources(
  execPath: string,
  resourcesPath: string,
  entrySourcePath: string
): DaemonHostSources {
  const appDir = winPath.dirname(execPath)
  return {
    appDir,
    execPath,
    resourcesPath,
    entrySourcePath,
    entryRelPath: toPosixRelative(appDir, entrySourcePath),
    windowsProcessTreeDir: join(resourcesPath, 'node_modules', '@vscode', 'windows-process-tree')
  }
}
