/** Relocate overlong Unix socket paths; token, PID record and history stay under userData (#17840). */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { posix } from 'node:path'
import { isMacAppStoreBuild } from '../../../../shared/mac-app-store'
import { unixSocketPathFits } from '../../../../shared/network/unix-socket-path-limit'
import { errnoCodeOrUnknown } from '../../../../shared/errors/errno-code'
import { PRIVATE_DIR_MODE } from './daemon-private-file-modes'

// Keep the fallback path independent of user-directory length.
export const SHORT_DAEMON_SOCKET_DIR_PREFIX = '/tmp/.orca-daemon-'

export class DaemonUnixSocketPathTooLongError extends Error {
  readonly code = 'ENAMETOOLONG'

  constructor() {
    super('The Mac App Store temporary directory cannot fit a local Unix socket path')
  }
}

function shortDaemonSocketRoot(uid: number, platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' && isMacAppStoreBuild
    ? posix.join(tmpdir(), `.orca-${uid}`)
    : `${SHORT_DAEMON_SOCKET_DIR_PREFIX}${uid}`
}

export function shortDaemonSocketDir(
  runtimeDir: string,
  uid: number,
  platform: NodeJS.Platform = process.platform
): string {
  const runtimeHash = createHash('sha256').update(runtimeDir).digest('hex').slice(0, 12)
  return posix.join(shortDaemonSocketRoot(uid, platform), runtimeHash)
}

export function resolveDaemonUnixSocketPath(
  runtimeDir: string,
  socketName: string,
  platform: NodeJS.Platform = process.platform,
  uid: number | undefined = process.getuid?.()
): string {
  const preferred = posix.join(runtimeDir, socketName)
  if (
    uid === undefined ||
    unixSocketPathFits(preferred, platform === 'darwin' ? 'darwin' : 'linux')
  ) {
    return preferred
  }
  const relocated = posix.join(shortDaemonSocketDir(runtimeDir, uid, platform), socketName)
  if (platform === 'darwin' && isMacAppStoreBuild && !unixSocketPathFits(relocated, 'darwin')) {
    throw new DaemonUnixSocketPathTooLongError()
  }
  return relocated
}

/** Refuse untrusted directories without repairing their permissions. */
export function ensureOwnedPrivateDir(dir: string, uid: number): void {
  try {
    mkdirSync(dir, { mode: PRIVATE_DIR_MODE })
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'EEXIST') {
      throw error
    }
  }
  const entry = lstatSync(dir)
  if (!entry.isDirectory() || entry.uid !== uid || (entry.mode & 0o077) !== 0) {
    throw new Error(`${dir} is not a private directory owned by this user`)
  }
}

/** Check before connecting too: a planted listener at this predictable path could receive the hello token. */
export function ensureDaemonSocketDir(
  socketPath: string,
  uid: number | undefined = process.getuid?.()
): void {
  if (
    uid === undefined ||
    (!socketPath.startsWith(`${SHORT_DAEMON_SOCKET_DIR_PREFIX}${uid}/`) &&
      !socketPath.startsWith(`${shortDaemonSocketRoot(uid)}/`))
  ) {
    return
  }
  const runtimeDir = posix.dirname(socketPath)
  ensureOwnedPrivateDir(posix.dirname(runtimeDir), uid)
  ensureOwnedPrivateDir(runtimeDir, uid)
}

export function daemonSocketDirIsTrusted(socketPath: string): boolean {
  try {
    ensureDaemonSocketDir(socketPath)
    return true
  } catch {
    return false
  }
}
