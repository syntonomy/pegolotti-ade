import { useCallback, useMemo } from 'react'
import { useAppStore } from '@/store'
import { recordCollapsedGroupChanges } from '@/store/slices/ui/collapsed-group-toggle'
import {
  getProjectGroupHeaderKey,
  isProjectOrPinnedSectionGroupKey,
  isProjectSectionGroupKey
} from '../../../../../../shared/sidebar-list/sections/group-keys'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'

export function useProjectCollapseAll(
  rows: readonly HostSectionRow[],
  collapsedGroups: ReadonlySet<string>,
  groupedByProject: boolean
) {
  const projectCollapseKeys = useMemo(
    () => (groupedByProject ? getRenderedProjectCollapseKeys(rows) : []),
    [groupedByProject, rows]
  )
  const allProjectsCollapsed = areAllProjectsCollapsed(projectCollapseKeys, collapsedGroups)
  const handleToggleAllProjects = useCallback(() => {
    const store = useAppStore.getState()
    void store.recordFeatureInteraction('projects-collapse-all')
    // Follow displayed state when a picker forces sections open.
    store.setCollapsedGroups(
      setAllProjectsCollapsed(store.collapsedGroups, projectCollapseKeys, !allProjectsCollapsed)
    )
  }, [allProjectsCollapsed, projectCollapseKeys])
  return { projectCollapseKeys, allProjectsCollapsed, handleToggleAllProjects }
}

export function useVisibleProjectSectionCount(
  sections: readonly { key: string }[],
  groups: readonly { id: string }[]
): number {
  return useMemo(
    () =>
      new Set([
        ...sections.map(({ key }) => key).filter(isProjectSectionGroupKey),
        ...groups.map(({ id }) => getProjectGroupHeaderKey(id))
      ]).size,
    [sections, groups]
  )
}

export function getRenderedProjectCollapseKeys(rows: readonly HostSectionRow[]): string[] {
  const keys = new Set<string>()
  for (const row of rows) {
    if (row.type !== 'header') {
      continue
    }
    const key = row.collapseKey ?? row.key
    if (isProjectOrPinnedSectionGroupKey(key)) {
      keys.add(key)
    }
  }
  return [...keys]
}

export function areAllProjectsCollapsed(
  projectKeys: readonly string[],
  collapsedGroups: ReadonlySet<string>
): boolean {
  return projectKeys.length > 0 && projectKeys.every((key) => collapsedGroups.has(key))
}

// Expanding clears pinned and every project key, including hidden nested projects.
export function setAllProjectsCollapsed(
  collapsedGroups: ReadonlySet<string>,
  projectKeys: readonly string[],
  collapsed: boolean
): Set<string> {
  const keys = collapsed
    ? projectKeys
    : [...collapsedGroups].filter(isProjectOrPinnedSectionGroupKey)
  const next = new Set(collapsedGroups)
  for (const key of keys) {
    if (collapsed) {
      next.add(key)
    } else {
      next.delete(key)
    }
  }
  return recordCollapsedGroupChanges(collapsedGroups, next, keys)
}
