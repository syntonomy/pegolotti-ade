import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { writeRollingFileBackup } from '../filesystem/rolling-file-backup'
import { renameDurableSync } from '../filesystem/durable-file-write'
import { fsyncFileSync } from '../../shared/secure-storage/secure-file'
import {
  createDefaultLocalOrcaProfile,
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  DEFAULT_LOCAL_ORCA_PROFILE_NAME,
  ORCA_PROFILE_INDEX_SCHEMA_VERSION,
  type CreateLocalOrcaProfileArgs,
  type CreateLocalOrcaProfileResult,
  type OrcaProfileIndex,
  type OrcaProfileListState,
  type OrcaProfileSummary
} from '../../shared/orca-profiles/orca-profiles'
import {
  getOrcaProfileDataFile,
  getOrcaProfileDirectory,
  getOrcaProfileIndexPath,
  getOrcaProfileStateDatabaseFile,
  hasOrcaProfileStateDatabase,
  getProfileUserDataPath
} from './profile-storage-paths'
import { copyLegacyStateToProfile } from './storage/profile-legacy-state-import'
import { supersedeCloudConnectAttempts } from './cloud-auth/profile-cloud-connect-attempts'
import { profileStateJsonExportPaths } from '../persistence/profile-state/legacy-json/profile-state-export-path'
import { hasProfileStateAuthorityMarker } from '../persistence/profile-state/database/profile-state-authority-marker'
import { profileStateDatabaseBackups } from '../persistence/profile-state/backup/profile-state-backup-path'
import { parseProfileIndex } from './profile-index-format'

export type ActiveOrcaProfileState = {
  index: OrcaProfileIndex
  profile: OrcaProfileSummary
  dataFile: string
  stateDatabaseFile: string
  profileDirectory: string
}

const profileIndexRevisions = new Map<string, number>()

function sanitizeProfileName(value: unknown): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed.length > 0 ? trimmed.slice(0, 80) : 'New Profile'
}

type ProfileIndexFileRead = { index: OrcaProfileIndex | null; missing: boolean }

function readProfileIndexFile(indexPath: string): ProfileIndexFileRead {
  try {
    return {
      index: parseProfileIndex(JSON.parse(readFileSync(indexPath, 'utf-8'))),
      missing: false
    }
  } catch (error) {
    return {
      index: null,
      missing: error instanceof Error && 'code' in error && error.code === 'ENOENT'
    }
  }
}

export function readProfileIndex(
  indexPath: string,
  options: { requireReadable?: boolean } = {}
): OrcaProfileIndex | null {
  // Recover from backup rather than orphan other profiles by resetting a corrupt index.
  let missing = true
  for (const path of [indexPath, `${indexPath}.bak`]) {
    const result = readProfileIndexFile(path)
    if (result.index) {
      return result.index
    }
    missing &&= result.missing
  }
  if (options.requireReadable && !missing) {
    throw new Error(`Could not read active profile index ${indexPath}`)
  }
  return null
}

export async function readActiveOrcaProfileSnapshot(
  userDataPath = getProfileUserDataPath()
): Promise<ActiveOrcaProfileState> {
  const indexPath = getOrcaProfileIndexPath(userDataPath)
  for (;;) {
    const revision = profileIndexRevisions.get(indexPath)
    const primary = await readProfileIndexFileAsync(indexPath)
    const backup = primary.index ? null : await readProfileIndexFileAsync(`${indexPath}.bak`)
    // A published switch or account change supersedes an already-open file's contents.
    if (revision !== profileIndexRevisions.get(indexPath)) {
      continue
    }
    const index = primary.index ?? backup?.index
    if (index) {
      return activeProfileState(index, userDataPath)
    }
    if (primary.missing && backup?.missing) {
      return readActiveOrcaProfile(userDataPath)
    }
    throw new Error(`Could not read active profile index ${indexPath}`)
  }
}

async function readProfileIndexFileAsync(indexPath: string): Promise<ProfileIndexFileRead> {
  try {
    return {
      index: parseProfileIndex(JSON.parse(await readFile(indexPath, 'utf-8'))),
      missing: false
    }
  } catch (error) {
    return {
      index: null,
      missing: error instanceof Error && 'code' in error && error.code === 'ENOENT'
    }
  }
}

export function writeProfileIndex(indexPath: string, index: OrcaProfileIndex): void {
  mkdirSync(dirname(indexPath), { recursive: true })
  // Never replace the recovery backup with a corrupt primary index.
  if (readProfileIndexFile(indexPath).index) {
    try {
      writeRollingFileBackup(indexPath, `${indexPath}.bak`)
    } catch {
      // Backup failure must not block the primary write.
    }
  }
  const tmpPath = `${indexPath}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmpPath, JSON.stringify(index, null, 2), 'utf-8')
    fsyncFileSync(tmpPath)
    renameDurableSync(tmpPath, indexPath)
    profileIndexRevisions.set(indexPath, (profileIndexRevisions.get(indexPath) ?? 0) + 1)
  } finally {
    rmSync(tmpPath, { force: true })
  }
}

function createInitialProfileIndex(now = Date.now()): OrcaProfileIndex {
  const profile = createDefaultLocalOrcaProfile(now)
  return {
    schemaVersion: ORCA_PROFILE_INDEX_SCHEMA_VERSION,
    activeProfileId: profile.id,
    profiles: [profile]
  }
}

export function loadOrCreateProfileIndex(userDataPath: string): OrcaProfileIndex {
  const indexPath = getOrcaProfileIndexPath(userDataPath)
  const index = readProfileIndex(indexPath, { requireReadable: true })
  if (index) {
    return index
  }
  const nextIndex = createInitialProfileIndex()
  writeProfileIndex(indexPath, nextIndex)
  return nextIndex
}

function getActiveProfile(index: OrcaProfileIndex): OrcaProfileSummary {
  return (
    index.profiles.find((profile) => profile.id === index.activeProfileId) ??
    index.profiles[0] ??
    createDefaultLocalOrcaProfile(Date.now())
  )
}

function activeProfileState(index: OrcaProfileIndex, userDataPath: string): ActiveOrcaProfileState {
  const profile = getActiveProfile(index)
  return {
    index,
    profile,
    dataFile: getOrcaProfileDataFile(profile.id, userDataPath),
    stateDatabaseFile: getOrcaProfileStateDatabaseFile(profile.id, userDataPath),
    profileDirectory: getOrcaProfileDirectory(profile.id, userDataPath)
  }
}

export function readActiveOrcaProfile(
  userDataPath = getProfileUserDataPath()
): ActiveOrcaProfileState {
  return activeProfileState(loadOrCreateProfileIndex(userDataPath), userDataPath)
}

export function ensureActiveOrcaProfile(
  userDataPath = getProfileUserDataPath()
): ActiveOrcaProfileState {
  const indexPath = getOrcaProfileIndexPath(userDataPath)
  let index = readProfileIndex(indexPath, { requireReadable: true })
  let shouldWriteIndex = !existsSync(indexPath)

  if (!index) {
    index = createInitialProfileIndex()
    shouldWriteIndex = true
  }

  const activeProfile = getActiveProfile(index)
  if (activeProfile.id !== index.activeProfileId) {
    index = { ...index, activeProfileId: activeProfile.id }
    shouldWriteIndex = true
  }

  const profileDirectory = getOrcaProfileDirectory(activeProfile.id, userDataPath)
  mkdirSync(profileDirectory, { recursive: true })
  const profileDatabaseFile = getOrcaProfileStateDatabaseFile(activeProfile.id, userDataPath)
  const profileDataFile = getOrcaProfileDataFile(activeProfile.id, userDataPath)
  let hasRetainedProfileStateAuthority = false
  try {
    hasRetainedProfileStateAuthority =
      hasProfileStateAuthorityMarker(profileDatabaseFile) ||
      profileStateJsonExportPaths(profileDataFile).length > 0 ||
      profileStateDatabaseBackups(profileDatabaseFile).length > 0
  } catch {
    // An unreadable profile directory must never trigger a fallback copy of legacy state.
    hasRetainedProfileStateAuthority = true
  }
  if (
    activeProfile.id === DEFAULT_LOCAL_ORCA_PROFILE_ID &&
    !hasOrcaProfileStateDatabase(activeProfile.id, userDataPath) &&
    !hasRetainedProfileStateAuthority
  ) {
    copyLegacyStateToProfile(userDataPath, activeProfile.id)
  }

  if (shouldWriteIndex) {
    writeProfileIndex(indexPath, index)
  }

  return {
    index,
    profile: activeProfile,
    dataFile: profileDataFile,
    stateDatabaseFile: profileDatabaseFile,
    profileDirectory
  }
}

export function isDefaultLocalOrcaProfileId(profileId: string): boolean {
  return profileId === DEFAULT_LOCAL_ORCA_PROFILE_ID
}

export function getOrcaProfileListState(
  userDataPath = getProfileUserDataPath()
): OrcaProfileListState {
  const { index } = readActiveOrcaProfile(userDataPath)
  return {
    activeProfileId: index.activeProfileId,
    profiles: index.profiles
  }
}

export function createLocalOrcaProfile(
  args: CreateLocalOrcaProfileArgs = {},
  userDataPath = getProfileUserDataPath()
): CreateLocalOrcaProfileResult {
  const index = loadOrCreateProfileIndex(userDataPath)
  const now = Date.now()
  const name = sanitizeProfileName(args.name)
  const profile: OrcaProfileSummary = {
    id: `local-${randomUUID()}`,
    name,
    avatar: {
      kind: 'initials',
      initials: (
        name.match(/[A-Za-z0-9]/)?.[0] ?? DEFAULT_LOCAL_ORCA_PROFILE_NAME[0]
      ).toUpperCase(),
      color: 'neutral'
    },
    kind: 'local',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now
  }
  const nextIndex: OrcaProfileIndex = {
    ...index,
    profiles: [...index.profiles, profile]
  }
  mkdirSync(getOrcaProfileDirectory(profile.id, userDataPath), { recursive: true })
  writeProfileIndex(getOrcaProfileIndexPath(userDataPath), nextIndex)
  return {
    activeProfileId: nextIndex.activeProfileId,
    profiles: nextIndex.profiles,
    profile
  }
}

export function setActiveOrcaProfile(
  profileId: string,
  userDataPath = getProfileUserDataPath()
): OrcaProfileListState {
  const index = loadOrCreateProfileIndex(userDataPath)
  const now = Date.now()
  let found = false
  const profiles = index.profiles.map((profile) => {
    if (profile.id !== profileId) {
      return profile
    }
    found = true
    return {
      ...profile,
      updatedAt: now,
      lastOpenedAt: now
    }
  })
  if (!found) {
    throw new Error('unknown_orca_profile')
  }
  const nextIndex: OrcaProfileIndex = {
    ...index,
    activeProfileId: profileId,
    profiles
  }
  mkdirSync(getOrcaProfileDirectory(profileId, userDataPath), { recursive: true })
  // A sign-in still in flight belongs to the profile being left.
  supersedeCloudConnectAttempts()
  writeProfileIndex(getOrcaProfileIndexPath(userDataPath), nextIndex)
  return {
    activeProfileId: nextIndex.activeProfileId,
    profiles: nextIndex.profiles
  }
}
