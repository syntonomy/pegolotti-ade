import { existsSync, readFileSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getSecretStore } from '../../../shared/secure-storage/secret-store'
import {
  OrcaCloudSessionStorageRefusedError,
  sealedStorageRefusal
} from './profile-cloud-session-sealing'
import { writeSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import type {
  OrcaCloudCapabilities,
  OrcaCloudOrgSummary,
  OrcaCloudSessionPersistence
} from '../../../shared/orca-profiles/orca-profiles'
import { getOrcaProfileDirectory } from '../profile-storage-paths'
import { allowsPlaintextOrcaCloudSession } from '../cloud-auth/profile-cloud-auth-config'
import {
  cloudSessionReadFailure,
  decodeCloudSession,
  sealedSessionFormat,
  type PersistedEncryptedSession,
  type PersistedPlaintextSession
} from './profile-cloud-session-format'

export type OrcaCloudSession = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  capabilities: OrcaCloudCapabilities
  organizations?: OrcaCloudOrgSummary[]
  issuer?: string
  /** Whose tokens these are, so a profile linked to someone else never uses them. Absent on older files. */
  identity?: OrcaCloudSessionIdentity
}

export type OrcaCloudSessionIdentity = { userId: string; cloudProfileId: string }

export type OrcaCloudSessionReadResult =
  | { status: 'found'; session: OrcaCloudSession; persistence: OrcaCloudSessionPersistence }
  | { status: 'missing'; persistence: 'none' }
  | { status: 'decrypt-failed'; persistence: 'none'; error: string }
  /** Unlike decrypt-failed, unreadable proves nothing and must not authorize replacement. */
  | { status: 'unreadable'; persistence: 'none'; error: string }

type CachedOrcaCloudSession = {
  session: OrcaCloudSession
  persistence: Exclude<OrcaCloudSessionPersistence, 'none'>
}

const memorySessions = new Map<string, CachedOrcaCloudSession>()
const sessionRevisions = new Map<string, number>()
export const MAX_MEMORY_CLOUD_SESSIONS = 64

function rememberMemorySession(key: string, session: CachedOrcaCloudSession): void {
  memorySessions.delete(key)
  memorySessions.set(key, session)
  while (memorySessions.size > MAX_MEMORY_CLOUD_SESSIONS) {
    const oldest = memorySessions.keys().next()
    if (oldest.done || oldest.value === key) {
      break
    }
    memorySessions.delete(oldest.value)
  }
}

export function orcaCloudSessionKey(profileId: string, userDataPath: string): string {
  return `${userDataPath}\0${profileId}`
}

export function getOrcaCloudSessionPath(profileId: string, userDataPath: string): string {
  return join(getOrcaProfileDirectory(profileId, userDataPath), 'account-session.json.enc')
}

// Disk may hold spent tokens: retry unsaved rotations on reads/quit until saved or superseded.
const unsavedRotations = new Map<
  string,
  { profileId: string; userDataPath: string; session: OrcaCloudSession }
>()

function writeOrcaCloudSession(
  profileId: string,
  userDataPath: string,
  session: OrcaCloudSession,
  requireSealed = false
): OrcaCloudSessionPersistence {
  const cacheKey = orcaCloudSessionKey(profileId, userDataPath)
  const secrets = getSecretStore()
  // Checked at write time: the store can change while a remote sign-in waits on the browser.
  const refusal = requireSealed ? sealedStorageRefusal(secrets) : null
  if (refusal) {
    throw new OrcaCloudSessionStorageRefusedError(refusal)
  }
  if (secrets.isEncryptionAvailable()) {
    const encrypted: PersistedEncryptedSession = {
      version: 1,
      format: sealedSessionFormat(secrets),
      savedAt: Date.now(),
      ciphertext: secrets.encryptString(JSON.stringify(session)).toString('base64')
    }
    writeSecureJsonFile(getOrcaCloudSessionPath(profileId, userDataPath), encrypted)
    rememberMemorySession(cacheKey, { session, persistence: 'encrypted' })
    return 'encrypted'
  }

  if (allowsPlaintextOrcaCloudSession()) {
    const plaintext: PersistedPlaintextSession = {
      version: 1,
      format: 'dev-plaintext-v1',
      savedAt: Date.now(),
      session
    }
    writeSecureJsonFile(getOrcaCloudSessionPath(profileId, userDataPath), plaintext)
    rememberMemorySession(cacheKey, { session, persistence: 'dev-plaintext' })
    return 'dev-plaintext'
  }

  // Production refresh tokens must not fall back to plaintext; retain them in memory until restart.
  rememberMemorySession(cacheKey, { session, persistence: 'memory-only' })
  return 'memory-only'
}

export function saveOrcaCloudSession(
  profileId: string,
  userDataPath: string,
  session: OrcaCloudSession,
  options: { spentOnFailure?: boolean; requireSealed?: boolean } = {}
): OrcaCloudSessionPersistence {
  const key = orcaCloudSessionKey(profileId, userDataPath)
  sessionRevisions.set(key, (sessionRevisions.get(key) ?? 0) + 1)
  try {
    const persistence = writeOrcaCloudSession(
      profileId,
      userDataPath,
      session,
      options.requireSealed
    )
    unsavedRotations.delete(key)
    return persistence
  } catch (error) {
    if (!options.spentOnFailure) {
      throw error
    }
    // Losing rotated tokens would replay spent disk tokens and risk revoking the family.
    unsavedRotations.set(key, { profileId, userDataPath, session })
    try {
      rmSync(getOrcaCloudSessionPath(profileId, userDataPath), { force: true })
    } catch {
      // A spent token left on disk costs one sign-in after restart, never a loop.
    }
    return 'memory-only'
  }
}

function retryUnsavedRotation(key: string): void {
  const unsaved = unsavedRotations.get(key)
  if (!unsaved) {
    return
  }
  try {
    writeOrcaCloudSession(unsaved.profileId, unsaved.userDataPath, unsaved.session)
    unsavedRotations.delete(key)
  } catch {
    // Retry unsaved rotation on the next read or quit flush.
  }
}

export function flushUnsavedOrcaCloudSessions(): void {
  for (const key of unsavedRotations.keys()) {
    retryUnsavedRotation(key)
  }
}

export function readOrcaCloudSession(
  profileId: string,
  userDataPath: string
): OrcaCloudSessionReadResult {
  const cacheKey = orcaCloudSessionKey(profileId, userDataPath)
  retryUnsavedRotation(cacheKey)
  const cached = cachedCloudSession(cacheKey)
  if (cached) {
    return cached
  }

  const path = getOrcaCloudSessionPath(profileId, userDataPath)
  if (!existsSync(path)) {
    return { status: 'missing', persistence: 'none' }
  }

  try {
    return decodeCachedCloudSession(readFileSync(path, 'utf-8'), cacheKey)
  } catch (error) {
    return cloudSessionReadFailure(error)
  }
}

function cachedCloudSession(cacheKey: string): OrcaCloudSessionReadResult | null {
  const unsaved = unsavedRotations.get(cacheKey)
  if (unsaved) {
    return { status: 'found', session: unsaved.session, persistence: 'memory-only' }
  }
  const memorySession = memorySessions.get(cacheKey)
  if (memorySession) {
    memorySessions.delete(cacheKey)
    memorySessions.set(cacheKey, memorySession)
    return {
      status: 'found',
      session: memorySession.session,
      persistence: memorySession.persistence
    }
  }

  return null
}

function decodeCachedCloudSession(contents: string, key: string): OrcaCloudSessionReadResult {
  const result = decodeCloudSession(contents)
  if (result.status === 'found' && result.persistence !== 'none') {
    rememberMemorySession(key, { session: result.session, persistence: result.persistence })
  }
  return result
}

export async function readOrcaCloudSessionSnapshot(
  profileId: string,
  userDataPath: string,
  readContents: (path: string) => Promise<string> = (path) => readFile(path, 'utf8')
): Promise<OrcaCloudSessionReadResult> {
  const key = orcaCloudSessionKey(profileId, userDataPath)
  const cached = cachedCloudSession(key)
  if (cached) {
    return cached
  }
  const revision = sessionRevisions.get(key) ?? 0
  let contents: string
  try {
    contents = await readContents(getOrcaCloudSessionPath(profileId, userDataPath))
  } catch (error) {
    if (revision !== (sessionRevisions.get(key) ?? 0)) {
      return cachedCloudSession(key) ?? { status: 'missing', persistence: 'none' }
    }
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR'
      ? { status: 'missing', persistence: 'none' }
      : cloudSessionReadFailure(error)
  }
  const current = cachedCloudSession(key)
  if (current || revision !== (sessionRevisions.get(key) ?? 0)) {
    return current ?? { status: 'missing', persistence: 'none' }
  }
  try {
    return decodeCachedCloudSession(contents, key)
  } catch (error) {
    return cloudSessionReadFailure(error)
  }
}

export function clearOrcaCloudSession(profileId: string, userDataPath: string): void {
  const key = orcaCloudSessionKey(profileId, userDataPath)
  sessionRevisions.set(key, (sessionRevisions.get(key) ?? 0) + 1)
  unsavedRotations.delete(key)
  memorySessions.delete(key)
  rmSync(getOrcaCloudSessionPath(profileId, userDataPath), { force: true })
}

export function getOrcaCloudMemorySessionCountForTests(): number {
  return memorySessions.size
}
