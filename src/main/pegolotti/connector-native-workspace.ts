import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { PEGOLOTTI_CONNECTOR_COORDINATOR_AGENTS_MD } from '../../shared/pegolotti-agent-app-integrity'
import { getFolderWorkspaceWorktreeHostId } from '../../shared/folder-workspaces/folder-workspace-worktree'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimePathsEqual } from '../runtime/workspaces/catalog/runtime-worktree-path-identity'

const OWNER_FILE = '.pegolotti-owner.json'
const OWNER_KIND = 'pegolotti-native-connectors'

/** The coordinator and its native workers both run in this profile-owned folder. */
export async function isPegolottiConnectorAuthoringFolder(path: string): Promise<boolean> {
  const owner = await readFile(join(path, OWNER_FILE), 'utf8').catch(() => null)
  if (owner === null) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(owner)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'kind' in parsed &&
      parsed.kind === OWNER_KIND
    )
  } catch {
    return false
  }
}

export async function preparePegolottiConnectorNativeWorkspace(
  runtime: Pick<
    OrcaRuntimeService,
    'listFolderWorkspaces' | 'listProjectGroups' | 'createProjectGroup' | 'createFolderWorkspace'
  >,
  profileDirectory: string,
  profileId: string,
  assertCurrent: () => void
): Promise<string> {
  assertCurrent()
  const path = join(profileDirectory, 'connector-authoring')
  const owner = JSON.stringify({
    kind: OWNER_KIND,
    profile: createHash('sha256').update(profileId).digest('hex')
  })
  await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error
    }
  })
  if (!(await lstat(path)).isDirectory() || !runtimePathsEqual(await realpath(path), path)) {
    throw new Error('Le dossier de préparation des connecteurs est indisponible.')
  }
  const marker = join(path, OWNER_FILE)
  const contents = await readdir(path)
  if (!contents.includes(OWNER_FILE) && contents.length > 0) {
    throw new Error('Le dossier de préparation contient des fichiers d’une autre provenance.')
  }
  assertCurrent()
  try {
    await writeFile(marker, owner, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error
    }
  }
  if (!(await lstat(marker)).isFile() || (await readFile(marker, 'utf8')) !== owner) {
    throw new Error('Le dossier de préparation appartient à un autre profil.')
  }
  const instructions = join(path, 'AGENTS.md')
  const current = await lstat(instructions).catch(() => null)
  if (
    !current ||
    (current.isFile() &&
      (await readFile(instructions, 'utf8')) !== PEGOLOTTI_CONNECTOR_COORDINATOR_AGENTS_MD)
  ) {
    await writeFile(instructions, PEGOLOTTI_CONNECTOR_COORDINATOR_AGENTS_MD, { mode: 0o600 })
  }
  assertCurrent()
  const folders = runtime.listFolderWorkspaces()
  const existing = folders.find((entry) => runtimePathsEqual(entry.folderPath, path))
  if (existing) {
    if (
      existing.isArchived ||
      getFolderWorkspaceWorktreeHostId(existing) !== LOCAL_EXECUTION_HOST_ID
    ) {
      throw new Error('L’espace de préparation des connecteurs est indisponible.')
    }
    return folderWorkspaceKey(existing.id)
  }
  const existingGroup = runtime
    .listProjectGroups()
    .find((entry) => entry.parentPath === path && !entry.connectionId)
  assertCurrent()
  const group =
    existingGroup ??
    (await runtime.createProjectGroup({ name: 'Connecteurs Pegolotti', parentPath: path }))
  assertCurrent()
  const created = await runtime.createFolderWorkspace({
    projectGroupId: group.id,
    name: 'Agent Connecteurs',
    folderPath: path,
    setupDecision: 'skip'
  })
  assertCurrent()
  return folderWorkspaceKey(created.folderWorkspace.id)
}
