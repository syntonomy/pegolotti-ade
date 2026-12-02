import { useEffect, useMemo, useState } from 'react'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { SidebarFilterState } from '../controls/sidebar-filter-actions'

export const guidedWorkspaceCollapsedGroups = new Set<string>()

export const guidedWorkspaceFilterState = {
  showSleepingWorkspaces: true,
  filterRepoIds: [],
  hideDefaultBranchWorkspace: false,
  hideAutomationGeneratedWorkspaces: false,
  hideCliCreatedWorkspaces: false,
  hideDetachedHeadWorkspaces: false,
  hideWorkspacesFromOtherDevices: false,
  alwaysShowDefaultBranchWorkspace: true,
  visibleWorkspaceHostIds: null,
  workspaceHostScope: LOCAL_EXECUTION_HOST_ID
} satisfies SidebarFilterState

export function useGuidedWorkspaceRows(
  enabled: boolean,
  catalog: readonly FolderWorkspace[],
  rows: HostSectionRow[]
): HostSectionRow[] {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null)
  useEffect(() => {
    const api = window.api.pegolotti
    if (!enabled || !api) {
      return
    }
    let active = true
    const catalogIds = new Set(catalog.map(({ id }) => id))
    void api
      .listMissions()
      .then((missions) => {
        if (active) {
          setIds(new Set(missions.map(({ id }) => id).filter((id) => catalogIds.has(id))))
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [enabled, catalog])
  return useMemo(
    () =>
      enabled
        ? rows.filter((row) => row.type === 'folder-workspace' && ids?.has(row.folderWorkspace.id))
        : rows,
    [enabled, ids, rows]
  )
}
