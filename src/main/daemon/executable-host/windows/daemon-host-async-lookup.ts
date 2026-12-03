import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import {
  collectDaemonHostBuildInventoryAsync,
  daemonHostBuildInventoryMatchesAsync,
  daemonHostPathExists,
  readDaemonHostBuildMarkerAsync
} from './daemon-host-build-inventory-async'
import { daemonHostBuildMatchesSource } from './daemon-host-build-record'
import { destPath, toPosixRelative, WINDOWS_PROCESS_TREE_REQUIRED } from './daemon-host-manifest'
import {
  currentBuildFingerprint,
  daemonHostSourceContext,
  daemonHostSources,
  getDaemonHostRootDir,
  type RelocatedDaemonHost
} from './daemon-host-source-identity'

export async function getRelocatedDaemonHostAsync(): Promise<RelocatedDaemonHost | null> {
  const context = daemonHostSourceContext()
  if (!context) {
    return null
  }
  const direct = join(context.resourcesPath, 'app.asar.unpacked', 'daemon-entry.js')
  const nested = join(context.resourcesPath, 'app.asar.unpacked', 'out', 'main', 'daemon-entry.js')
  const entrySourcePath = (await daemonHostPathExists(direct))
    ? direct
    : (await daemonHostPathExists(nested))
      ? nested
      : (context.observedEntryPath ?? nested)
  const sources = daemonHostSources(context.execPath, context.resourcesPath, entrySourcePath)
  const inventory = await collectDaemonHostBuildInventoryAsync(sources)
  const fingerprint = currentBuildFingerprint(sources, inventory?.fingerprint ?? null)
  if (!fingerprint) {
    return null
  }
  const version = getAppEnvironment().getVersion()
  const root = join(getDaemonHostRootDir(), version)
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  const candidates = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('build-'))
      .map(async (entry) => {
        const dest = join(root, entry.name)
        return { dest, marker: await readDaemonHostBuildMarkerAsync(dest) }
      })
  )
  candidates.sort((left, right) =>
    (right.marker?.completedAt ?? '').localeCompare(left.marker?.completedAt ?? '')
  )
  for (const { dest, marker } of candidates) {
    if (
      !marker ||
      !daemonHostBuildMatchesSource(marker, sources, dest, version, fingerprint) ||
      !(await daemonHostBuildInventoryMatchesAsync(dest, marker))
    ) {
      continue
    }
    const execPath = join(dest, marker.executableName)
    const entryPath = destPath(dest, marker.entryRelPath)
    const processTreeDir = destPath(
      dest,
      toPosixRelative(sources.appDir, sources.windowsProcessTreeDir)
    )
    const required = [
      execPath,
      entryPath,
      ...WINDOWS_PROCESS_TREE_REQUIRED.map((relative) => destPath(processTreeDir, relative))
    ]
    let complete = true
    for (const path of required) {
      if (!(await daemonHostPathExists(path))) {
        complete = false
        break
      }
    }
    if (complete) {
      return { execPath, entryPath }
    }
  }
  return null
}
