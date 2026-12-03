import { access, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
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
import { hashDaemonHostFileAsync } from './daemon-host-file-hash-cache'
import {
  buildDaemonHostManifest,
  daemonHostProcessPackageDir,
  destPath,
  type DaemonHostSources
} from './daemon-host-manifest'

export async function daemonHostPathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function collectCodeFiles(path: string, relative: string): Promise<DaemonHostBuildFile[]> {
  if ((await stat(path)).isFile()) {
    return [{ path: relative, sha256: await hashDaemonHostFileAsync(path) }]
  }
  const files: DaemonHostBuildFile[] = []
  for (const name of (await readdir(path)).sort()) {
    files.push(...(await collectCodeFiles(join(path, name), `${relative}/${name}`)))
  }
  return files
}

export async function collectDaemonHostBuildInventoryAsync(
  sources: DaemonHostSources
): Promise<DaemonHostBuildInventory | null> {
  try {
    for (const operation of buildDaemonHostManifest(sources)) {
      if (!operation.optional && !(await daemonHostPathExists(operation.sourcePath))) {
        return null
      }
    }
    const packageDir = daemonHostProcessPackageDir(sources)
    const exports = daemonHostProcessExports(
      JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
    )
    if (!exports) {
      return null
    }
    for (const relative of exports) {
      if (!(await daemonHostPathExists(destPath(packageDir, relative)))) {
        return null
      }
    }
    const files: DaemonHostBuildFile[] = []
    for (const root of daemonHostBuildCodeRoots(sources)) {
      if (root.optional && !(await daemonHostPathExists(root.path))) {
        continue
      }
      files.push(...(await collectCodeFiles(root.path, root.relative)))
    }
    return daemonHostBuildInventory(sources, files)
  } catch {
    return null
  }
}

export async function readDaemonHostBuildMarkerAsync(
  root: string
): Promise<DaemonHostBuildMarker | null> {
  try {
    return parseDaemonHostBuildMarker(
      JSON.parse(await readFile(join(root, DAEMON_HOST_MARKER_NAME), 'utf8'))
    )
  } catch {
    return null
  }
}

export async function daemonHostBuildInventoryMatchesAsync(
  root: string,
  inventory: DaemonHostBuildInventory
): Promise<boolean> {
  try {
    for (const file of inventory.files) {
      if ((await hashDaemonHostFileAsync(destPath(root, file.path))) !== file.sha256) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}
