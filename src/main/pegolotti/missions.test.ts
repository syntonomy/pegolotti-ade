import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../shared/orca-profiles/constants'
import { createProjectGroup } from '../../shared/project/groups/project-groups'
import { FolderWorkspacePersistenceOperations } from '../persistence/restoring-sessions/folder-workspace-operations'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { createMission, missionFromWorkspace, missionWorkspaces } from './missions'

const unused = (): never => {
  throw new Error('unused')
}

it('creates a native workspace for each mission in the same profile group', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-missions-'))
  try {
    const state = getDefaultPersistedState(directory)
    const folders = new FolderWorkspacePersistenceOperations({
      state,
      scheduleSave: () => {},
      removeWorkspaceLineageForRemovedFolder: () => {},
      pruneMobileClientTabSelections: () => {},
      hydrateRepo: (repo) => repo
    })
    const store: RuntimeStore = {
      getProjectGroups: () => state.projectGroups ?? [],
      createProjectGroup: (input) => {
        const group = createProjectGroup({ ...input, tabOrder: 0 })
        state.projectGroups = [...(state.projectGroups ?? []), group]
        return group
      },
      createFolderWorkspace: (input) => folders.createFolderWorkspace(input),
      getFolderWorkspaces: () => folders.getFolderWorkspaces(),
      getRepos: () => [],
      getSettings: () => state.settings,
      getRepo: unused,
      addRepo: unused,
      updateRepo: unused,
      getAllWorktreeMeta: unused,
      getWorktreeMeta: unused,
      setWorktreeMeta: unused,
      removeWorktreeMeta: unused,
      getGitHubCache: unused
    }
    const controller = new RuntimeProjectGroupController({
      getStore: () => store,
      resolveRepo: unused,
      notifyReposChanged: () => {},
      resolveFolderConnectionId: () => null,
      teardownFolderWorkspacePtys: async () => {},
      acquireFileWatcherRemoval: unused,
      cleanupRemovedFolderWorkspaceState: () => {},
      emitWorktreeLifecycle: () => {}
    })
    const runtime = {
      listVisibleProjectGroups: () => controller.listVisibleGroups(),
      listVisibleFolderWorkspaces: () => controller.listVisibleFolderWorkspaces(),
      createProjectGroup: controller.createGroup.bind(controller),
      createFolderWorkspace: controller.createFolderWorkspace.bind(controller)
    }

    const missions = await Promise.all([
      createMission(
        runtime,
        directory,
        {
          title: 'Carte de décembre',
          objective: 'Préparer cinq plats de saison.'
        },
        () => {}
      ),
      createMission(runtime, directory, { title: 'Inventaire cuisine' }, () => {})
    ])

    const rows = missionWorkspaces(runtime, directory).map(missionFromWorkspace)
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          id: missions[0].id,
          title: 'Carte de décembre',
          objective: 'Préparer cinq plats de saison.'
        },
        { id: missions[1].id, title: 'Inventaire cuisine', objective: '' }
      ])
    )
    expect(
      new Set(missionWorkspaces(runtime, directory).map(({ projectGroupId }) => projectGroupId))
        .size
    ).toBe(1)
    expect(await readdir(directory)).toHaveLength(2)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
