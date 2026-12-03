import { createHash } from 'node:crypto'
import { join, win32 as winPath } from 'node:path'
import {
  daemonHostExeName,
  daemonHostProcessPackageDir,
  daemonHostWindowsRegistryDir,
  WINDOWS_REGISTRY_REQUIRED,
  daemonHostFitsPathBudget,
  destPath,
  toPosixRelative,
  type DaemonHostSources
} from './daemon-host-manifest'

export const DAEMON_HOST_MARKER_NAME = '.materialized.json'

export type DaemonHostBuildFile = { path: string; sha256: string }

export type DaemonHostBuildInventory = {
  fingerprint: string
  runtimeVersion: string
  executableName: string
  entryRelPath: string
  files: DaemonHostBuildFile[]
}

export type DaemonHostBuildMarker = DaemonHostBuildInventory & {
  version: string
  completedAt: string
}

function runtimeVersion(): string {
  return `${process.versions.electron ?? `node-${process.versions.node}`}:${process.arch}`
}

function fingerprintInventory(inventory: Omit<DaemonHostBuildInventory, 'fingerprint'>): string {
  return createHash('sha256').update(JSON.stringify(inventory)).digest('hex')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSafeRelativePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !value.includes('\\') &&
    !value.includes(':') &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  )
}

export function daemonHostProcessExports(manifest: unknown): string[] | null {
  if (
    !isRecord(manifest) ||
    manifest.name !== '@orca/process-host' ||
    !isRecord(manifest.exports)
  ) {
    return null
  }
  const paths: string[] = []
  for (const entry of Object.values(manifest.exports)) {
    if (!isRecord(entry) || typeof entry.default !== 'string') {
      return null
    }
    const relative = entry.default.startsWith('./') ? entry.default.slice(2) : entry.default
    if (!isSafeRelativePath(relative) || !relative.startsWith('dist/')) {
      return null
    }
    paths.push(relative)
  }
  return paths.length ? paths : null
}

export function daemonHostBuildCodeRoots(sources: DaemonHostSources) {
  const processHostDir = daemonHostProcessPackageDir(sources)
  const registryDir = daemonHostWindowsRegistryDir(sources)
  const codeRoot = (
    path: string,
    optional = false,
    relative = toPosixRelative(sources.appDir, path)
  ) => ({ path, optional, relative })
  return [
    codeRoot(sources.entrySourcePath, false, sources.entryRelPath),
    codeRoot(join(winPath.dirname(sources.entrySourcePath), 'chunks'), true),
    codeRoot(join(sources.resourcesPath, 'app.asar.unpacked', 'out', 'package.json'), true),
    codeRoot(join(processHostDir, 'package.json')),
    codeRoot(join(processHostDir, 'dist')),
    ...WINDOWS_REGISTRY_REQUIRED.map((relative) => codeRoot(destPath(registryDir, relative)))
  ]
}

export function daemonHostBuildInventory(
  sources: DaemonHostSources,
  files: DaemonHostBuildFile[]
): DaemonHostBuildInventory {
  files.sort((left, right) => left.path.localeCompare(right.path, 'en'))
  const inventory = {
    runtimeVersion: runtimeVersion(),
    executableName: daemonHostExeName(sources.execPath),
    entryRelPath: sources.entryRelPath,
    files
  }
  return { fingerprint: fingerprintInventory(inventory), ...inventory }
}

function isBuildFile(value: unknown): value is DaemonHostBuildFile {
  return (
    isRecord(value) &&
    isSafeRelativePath(value.path) &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.sha256)
  )
}

export function parseDaemonHostBuildMarker(parsed: unknown): DaemonHostBuildMarker | null {
  if (
    !isRecord(parsed) ||
    typeof parsed.version !== 'string' ||
    typeof parsed.completedAt !== 'string' ||
    typeof parsed.fingerprint !== 'string' ||
    typeof parsed.runtimeVersion !== 'string' ||
    !isSafeRelativePath(parsed.executableName) ||
    parsed.executableName.includes('/') ||
    !isSafeRelativePath(parsed.entryRelPath) ||
    !Array.isArray(parsed.files) ||
    !parsed.files.every(isBuildFile)
  ) {
    return null
  }
  const inventory = {
    runtimeVersion: parsed.runtimeVersion,
    executableName: parsed.executableName,
    entryRelPath: parsed.entryRelPath,
    files: parsed.files
  }
  if (parsed.fingerprint !== fingerprintInventory(inventory)) {
    return null
  }
  return {
    ...inventory,
    fingerprint: parsed.fingerprint,
    version: parsed.version,
    completedAt: parsed.completedAt
  }
}

export function daemonHostBuildRuntimeMatches(
  inventory: DaemonHostBuildInventory,
  sources: DaemonHostSources
): boolean {
  return (
    inventory.runtimeVersion === runtimeVersion() &&
    inventory.executableName === daemonHostExeName(sources.execPath) &&
    inventory.entryRelPath === sources.entryRelPath &&
    WINDOWS_REGISTRY_REQUIRED.every((relative) =>
      inventory.files.some(
        (file) =>
          file.path ===
          `${toPosixRelative(sources.appDir, daemonHostWindowsRegistryDir(sources))}/${relative}`
      )
    ) &&
    inventory.files.some(
      (file) =>
        file.path ===
        `${toPosixRelative(sources.appDir, daemonHostProcessPackageDir(sources))}/package.json`
    )
  )
}

export function daemonHostBuildMatchesSource(
  marker: DaemonHostBuildMarker,
  sources: DaemonHostSources,
  destination: string,
  version: string,
  fingerprint: string
): boolean {
  return (
    daemonHostFitsPathBudget(sources, destination) &&
    marker.version === version &&
    daemonHostBuildRuntimeMatches(marker, sources) &&
    marker.fingerprint === fingerprint
  )
}
