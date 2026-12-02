import { randomUUID } from 'node:crypto'
import { mkdir, rmdir } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { PegolottiMission, PegolottiMissionInput } from '../../shared/pegolotti-missions'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

type MissionRuntime = Pick<
  OrcaRuntimeService,
  | 'listVisibleProjectGroups'
  | 'listVisibleFolderWorkspaces'
  | 'createProjectGroup'
  | 'createFolderWorkspace'
>

function findMissionGroup(runtime: MissionRuntime, directory: string) {
  return runtime
    .listVisibleProjectGroups()
    .find(
      (group) =>
        !group.connectionId &&
        group.parentPath &&
        isAbsolute(group.parentPath) &&
        relative(directory, group.parentPath) === ''
    )
}

export function missionWorkspaces(
  runtime: MissionRuntime,
  directory: string,
  { includeArchived = false }: { includeArchived?: boolean } = {}
): FolderWorkspace[] {
  const group = findMissionGroup(runtime, directory)
  if (!group) {
    return []
  }
  return runtime
    .listVisibleFolderWorkspaces()
    .filter(
      (workspace) =>
        workspace.projectGroupId === group.id &&
        !workspace.connectionId &&
        (includeArchived || !workspace.isArchived) &&
        isAbsolute(workspace.folderPath) &&
        relative(directory, dirname(workspace.folderPath)) === ''
    )
}

export function missionFromWorkspace(workspace: FolderWorkspace): PegolottiMission {
  return { id: workspace.id, title: workspace.name, objective: workspace.comment }
}

export async function createMission(
  runtime: MissionRuntime,
  directory: string,
  input: PegolottiMissionInput,
  assertCurrentProfile: () => void
): Promise<PegolottiMission> {
  await mkdir(directory, { recursive: true })
  const folderPath = join(directory, randomUUID())
  await mkdir(folderPath)
  let registered = false
  try {
    assertCurrentProfile()
    const group =
      findMissionGroup(runtime, directory) ??
      (await runtime.createProjectGroup({
        name: 'Missions Pegolotti',
        parentPath: directory
      }))
    assertCurrentProfile()
    const { folderWorkspace } = await runtime.createFolderWorkspace({
      projectGroupId: group.id,
      name: input.title,
      comment: input.objective,
      folderPath,
      setupDecision: 'skip',
      onWorkspaceCreated: () => {
        registered = true
      }
    })
    return missionFromWorkspace(folderWorkspace)
  } catch (error) {
    // A registered workspace may already contain files written by a native workspace hook.
    if (!registered) {
      await rmdir(folderPath).catch(() => {})
    }
    throw error
  }
}
