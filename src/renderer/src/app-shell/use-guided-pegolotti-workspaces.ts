import { useEffect } from 'react'
import { activateAndRevealFolderWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'

export function useGuidedPegolottiWorkspaces(open: boolean): void {
  useEffect(() => {
    const api = window.api?.pegolotti
    if (!open || !api) {
      return
    }
    let active = true
    const store = useAppStore.getState()
    store.setSidebarOpen(true)
    store.showRightSidebarFiles()
    void api
      .listMissions()
      .then(async (missions) => {
        if (!active) {
          return
        }
        const current = useAppStore.getState().activeWorktreeId
        if (missions.some((mission) => folderWorkspaceKey(mission.id) === current)) {
          return
        }
        store.setActiveWorktree(null)
        const [first] = missions
        if (first) {
          await store.fetchFolderWorkspaces({ runtimeEnvironmentId: null })
          if (active && !useAppStore.getState().activeWorktreeId) {
            activateAndRevealFolderWorkspace(first.id, {
              providesInitialSurface: true,
              revealInSidebar: false
            })
          }
        }
      })
      .catch(() => {
        if (active) {
          store.setActiveWorktree(null)
        }
      })
    return () => {
      active = false
    }
  }, [open])
}
