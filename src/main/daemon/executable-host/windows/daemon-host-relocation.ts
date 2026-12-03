import { daemonHostBuildMatchesSource } from './daemon-host-build-record'
import {
  currentBuildFingerprint,
  daemonHostSourceContext,
  daemonHostSources,
  getDaemonHostRootDir,
  isPackagedElectronWin32,
  type RelocatedDaemonHost
} from './daemon-host-source-identity'
export { getDaemonHostRootDir } from './daemon-host-source-identity'
export type { RelocatedDaemonHost } from './daemon-host-source-identity'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import {
  buildDaemonHostManifest,
  daemonHostFitsPathBudget,
  destPath,
  executeManifest,
  toPosixRelative,
  WINDOWS_PROCESS_TREE_REQUIRED,
  type DaemonHostSources
} from './daemon-host-manifest'
import {
  collectDaemonHostBuildInventory,
  daemonHostBuildInventoryMatches,
  readDaemonHostBuildMarker,
  writeDaemonHostBuildMarker
} from './daemon-host-build-inventory'
import type { ProcessLivenessVerdict } from '../../endpoint/identity/daemon-incarnation-evidence-types'
import {
  daemonHostStagingName,
  reclaimAbandonedDaemonHostStaging,
  reclaimUnownedDaemonHostDir
} from './daemon-host-reclaim'
import { parseDaemonPidFile } from '../../endpoint/identity/daemon-pid-file-parse'
import { quarantineCorruptDaemonPidRecord } from '../../endpoint/identity/daemon-pid-record-quarantine'
import {
  inspectProcessLiveness,
  mergeProcessLivenessVerdict
} from '../../endpoint/identity/daemon-process-inspection'

// Copy the Electron runtime outside NSIS's install-directory kill zone; failures fall back to the install runtime.

// Match getDaemonEntryPath() so relocation copies the same entry the install runtime would fork.
function resolveEntrySourcePath(resourcesPath: string, observedEntryPath?: string): string {
  const unpackedRoot = join(resourcesPath, 'app.asar.unpacked')
  const direct = join(unpackedRoot, 'daemon-entry.js')
  if (existsSync(direct)) {
    return direct
  }
  const nested = join(unpackedRoot, 'out', 'main', 'daemon-entry.js')
  return existsSync(nested) ? nested : (observedEntryPath ?? nested)
}

function collectDaemonHostSources(): DaemonHostSources | null {
  const context = daemonHostSourceContext()
  if (!context) {
    return null
  }
  return daemonHostSources(
    context.execPath,
    context.resourcesPath,
    resolveEntrySourcePath(context.resourcesPath, context.observedEntryPath)
  )
}

function processTreeRelDir(sources: DaemonHostSources): string {
  return toPosixRelative(sources.appDir, sources.windowsProcessTreeDir)
}

function missingProcessTreeFiles(packageDir: string): boolean {
  return WINDOWS_PROCESS_TREE_REQUIRED.some(
    (relative) => !existsSync(join(packageDir, ...relative.split('/')))
  )
}

/** Require matching runtime and code inventory; app version alone cannot identify same-version builds. */
export function getRelocatedDaemonHost(): RelocatedDaemonHost | null {
  const sources = collectDaemonHostSources()
  if (!sources) {
    return null
  }
  const inventory = collectDaemonHostBuildInventory(sources)
  return findRelocatedDaemonHost(
    sources,
    currentBuildFingerprint(sources, inventory?.fingerprint ?? null)
  )
}

function findRelocatedDaemonHost(
  sources: DaemonHostSources,
  fingerprint: string | null
): RelocatedDaemonHost | null {
  if (fingerprint === null) {
    return null
  }
  const version = getAppEnvironment().getVersion()
  const versionRoot = join(getDaemonHostRootDir(), version)
  let builds
  try {
    builds = readdirSync(versionRoot, { withFileTypes: true })
  } catch {
    return null
  }
  const candidates = builds
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('build-'))
    .map((entry) => ({
      dest: join(versionRoot, entry.name),
      marker: readDaemonHostBuildMarker(join(versionRoot, entry.name))
    }))
    .sort((left, right) =>
      (right.marker?.completedAt ?? '').localeCompare(left.marker?.completedAt ?? '')
    )
  for (const { dest, marker } of candidates) {
    if (
      !marker ||
      !daemonHostBuildMatchesSource(marker, sources, dest, version, fingerprint) ||
      !daemonHostBuildInventoryMatches(dest, marker)
    ) {
      continue
    }
    const execPath = join(dest, marker.executableName)
    const entryPath = destPath(dest, marker.entryRelPath)
    if (
      !existsSync(execPath) ||
      !existsSync(entryPath) ||
      missingProcessTreeFiles(destPath(dest, processTreeRelDir(sources)))
    ) {
      continue
    }
    return { execPath, entryPath }
  }
  return null
}

/** Publish a complete immutable copy by rename; return null so callers can fall back on failure. */
export function materializeRelocatedDaemonHost(): RelocatedDaemonHost | null {
  const sources = collectDaemonHostSources()
  if (!sources) {
    return null
  }
  const inventory = collectDaemonHostBuildInventory(sources)
  const existing = findRelocatedDaemonHost(
    sources,
    currentBuildFingerprint(sources, inventory?.fingerprint ?? null)
  )
  if (existing) {
    return existing
  }
  // Reject incomplete sources before copying a runtime the mirror check would refuse anyway.
  if (!inventory || missingProcessTreeFiles(sources.windowsProcessTreeDir)) {
    return null
  }
  const version = getAppEnvironment().getVersion()
  const root = getDaemonHostRootDir()
  const versionRoot = join(root, version)
  const nonce = randomBytes(6).toString('hex')
  // Keep the unique name short for conpty; the marker carries the fingerprint.
  const dest = join(versionRoot, `build-${nonce}`)
  if (!daemonHostFitsPathBudget(sources, dest)) {
    console.warn(`[daemon] Not relocating the daemon host: ${dest} is too deep for conpty.dll`)
    return null
  }
  const staging = join(versionRoot, daemonHostStagingName(process.pid, nonce))
  try {
    mkdirSync(versionRoot, { recursive: true })
    executeManifest(buildDaemonHostManifest(sources), staging)
    writeDaemonHostBuildMarker(staging, version, inventory)
    // Publish a new immutable build; a same-version daemon may still load files from an older mirror.
    renameSync(staging, dest)
  } catch {
    try {
      rmSync(staging, { recursive: true, force: true })
    } catch {
      // Best-effort staging cleanup.
    }
    return null
  }
  return findRelocatedDaemonHost(sources, inventory.fingerprint)
}

export type PinnedDaemonVersionsEvidence =
  | { status: 'complete'; versionLiveness: ReadonlyMap<string, ProcessLivenessVerdict> }
  | { status: 'unverifiable'; reason: string }

/** Pin versions conservatively by PID liveness; unreadable records veto pruning. */
export function collectPinnedDaemonVersions(runtimeDir: string): PinnedDaemonVersionsEvidence {
  const versionLiveness = new Map<string, ProcessLivenessVerdict>()
  let entries
  try {
    entries = readdirSync(runtimeDir, { withFileTypes: true })
  } catch {
    return { status: 'unverifiable', reason: 'the daemon runtime directory could not be read' }
  }
  for (const entry of entries) {
    if (!entry.isFile() || !/^daemon-v\d+\.pid$/.test(entry.name)) {
      continue
    }
    let contents
    try {
      contents = readFileSync(join(runtimeDir, entry.name), 'utf8')
    } catch {
      // Read failures veto this prune; retry from the record on the next launch.
      return {
        status: 'unverifiable',
        reason: `the daemon pid file could not be read: ${entry.name}`
      }
    }
    const parsed = parseDaemonPidFile(contents)
    // Records are empty during publication; a torn record must veto pruning instead of appearing legacy.
    if (!parsed || !Number.isInteger(parsed.pid) || parsed.pid <= 0) {
      return {
        status: 'unverifiable',
        reason: quarantineCorruptDaemonPidRecord(runtimeDir, entry.name, contents)
      }
    }
    // Pre-relocation daemons run from the install directory and pin no relocated host.
    if (parsed.appVersion === null) {
      continue
    }
    const verdict = inspectProcessLiveness(parsed.pid)
    versionLiveness.set(
      parsed.appVersion,
      mergeProcessLivenessVerdict(versionLiveness.get(parsed.appVersion), verdict)
    )
  }
  return { status: 'complete', versionLiveness }
}

export function pruneOldDaemonHosts(evidence: PinnedDaemonVersionsEvidence): void {
  if (!isPackagedElectronWin32()) {
    return
  }
  pruneDaemonHostStaging()
  if (evidence.status === 'unverifiable') {
    console.warn(`[daemon] Skipping daemon-host prune: ${evidence.reason}`)
    return
  }
  const version = getAppEnvironment().getVersion()
  const root = getDaemonHostRootDir()
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    // A published current-version build can belong to a daemon that has not written its pid yet.
    if (!entry.isDirectory() || entry.name === version) {
      continue
    }
    // Only a complete runtime-directory listing permits treating unrecorded versions as unowned.
    const verdict = evidence.versionLiveness.get(entry.name) ?? { status: 'exited' }
    reclaimUnownedDaemonHostDir(verdict, join(root, entry.name))
  }
}

/** Reclaim only copies whose writer positively exited, independently of daemon pid publication. */
export function pruneDaemonHostStaging(): void {
  if (isPackagedElectronWin32()) {
    reclaimAbandonedDaemonHostStaging(
      join(getDaemonHostRootDir(), getAppEnvironment().getVersion())
    )
  }
}
