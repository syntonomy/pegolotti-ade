import type { AgentSessionWorkspaceKind } from '../lifecycle/agent-session-record'

export type StructuredSessionWorkspaceRemovedDetails = {
  workspaceKind: AgentSessionWorkspaceKind
}

export function readStructuredSessionWorkspaceRemovedDetails(
  value: unknown
): StructuredSessionWorkspaceRemovedDetails | undefined {
  if (value !== null && typeof value === 'object' && 'workspaceKind' in value) {
    const { workspaceKind } = value
    if (workspaceKind === 'folder' || workspaceKind === 'git-worktree') {
      return { workspaceKind }
    }
  }
  return undefined
}
