import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hashDaemonHostFile } from './daemon-host-file-hash-cache'
import {
  buildDaemonHostManifest,
  daemonHostProcessPackageDir,
  destPath,
  type DaemonHostSources
} from './daemon-host-manifest'
import {
  DAEMON_HOST_MARKER_NAME,
  daemonHostBuildCodeRoots,
  daemonHostBuildInventory,
  daemonHostProcessExports,
  parseDaemonHostBuildMarker,
  type DaemonHostBuildFile,
  type DaemonHostBuildInventory,
  type DaemonHostBuildMarker
} from './daemon-host-build-record'
export { DAEMON_HOST_MARKER_NAME, daemonHostBuildRuntimeMatches } from './daemon-host-build-record'
export type { DaemonHostBuildInventory, DaemonHostBuildMarker } from './daemon-host-build-record'

function collectCodeFiles(sourcePath: string, destRel: string): DaemonHostBuildFile[] {
  if (statSync(sourcePath).isFile()) {
    return [{ path: destRel, sha256: hashDaemonHostFile(sourcePath) }]
  }
  return readdirSync(sourcePath)
    .sort()
    .flatMap((name) => collectCodeFiles(join(sourcePath, name), `${destRel}/${name}`))
}

/** Fingerprint code and layout without hashing the large Electron executable. */
export function collectDaemonHostBuildInventory(
  sources: DaemonHostSources
): DaemonHostBuildInventory | null {
  try {
    if (buildDaemonHostManifest(sources).some((op) => !op.optional && !existsSync(op.sourcePath))) {
      return null
    }
    const processHostDir = daemonHostProcessPackageDir(sources)
    const exports = daemonHostProcessExports(
      JSON.parse(readFileSync(join(processHostDir, 'package.json'), 'utf8'))
    )
    if (!exports || exports.some((relative) => !existsSync(destPath(processHostDir, relative)))) {
      return null
    }
    const files = daemonHostBuildCodeRoots(sources).flatMap(({ path, optional, relative }) =>
      optional && !existsSync(path) ? [] : collectCodeFiles(path, relative)
    )
    return daemonHostBuildInventory(sources, files)
  } catch {
    return null
  }
}

export function readDaemonHostBuildMarker(root: string): DaemonHostBuildMarker | null {
  try {
    return parseDaemonHostBuildMarker(
      JSON.parse(readFileSync(join(root, DAEMON_HOST_MARKER_NAME), 'utf8'))
    )
  } catch {
    return null
  }
}

export function daemonHostBuildInventoryMatches(
  root: string,
  inventory: DaemonHostBuildInventory
): boolean {
  try {
    return inventory.files.every(
      (file) => hashDaemonHostFile(destPath(root, file.path)) === file.sha256
    )
  } catch {
    return false
  }
}

export function writeDaemonHostBuildMarker(
  root: string,
  version: string,
  inventory: DaemonHostBuildInventory
): void {
  if (!daemonHostBuildInventoryMatches(root, inventory)) {
    throw new Error('daemon-host relocation: code changed while copying')
  }
  const marker: DaemonHostBuildMarker = {
    ...inventory,
    version,
    completedAt: new Date().toISOString()
  }
  writeFileSync(join(root, DAEMON_HOST_MARKER_NAME), JSON.stringify(marker))
}
