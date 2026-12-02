import type { BotRef } from '@/lib/bot-hosts'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceChildWorktrees } from '../../../../../shared/folder-workspace-child-worktrees'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../../shared/worktree/types'

export function worldActorWorkspaces(
  bots: readonly (BotRef & { folderWorkspaceId: string })[],
  children: ReadonlyMap<string, readonly Worktree[]>
): ReadonlyMap<ExecutionHostId, ReadonlyMap<string, BotRef>> {
  const owners = new Map<ExecutionHostId, Map<string, BotRef>>()
  const hostWorkspaces = (host: ExecutionHostId): Map<string, BotRef> => {
    const existing = owners.get(host)
    if (existing) {
      return existing
    }
    const workspaces = new Map<string, BotRef>()
    owners.set(host, workspaces)
    return workspaces
  }
  for (const bot of bots) {
    hostWorkspaces(bot.hostId).set(folderWorkspaceKey(bot.folderWorkspaceId), bot)
  }
  for (const bot of bots) {
    const home = composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(bot.folderWorkspaceId))
    const lineage = getFolderWorkspaceChildWorktrees(home, children)
    const worktrees = [
      ...lineage.childWorktrees,
      ...[...lineage.lineageChildrenByParentIdentity.values()].flat()
    ]
    for (const worktree of worktrees) {
      const host = parseRoutableExecutionHostId(worktree.hostId)
      if (!host || host.kind === 'ssh') {
        continue
      }
      const workspaces = hostWorkspaces(host.id)
      if (!workspaces.has(worktree.id)) {
        workspaces.set(worktree.id, bot)
      }
    }
  }
  return owners
}
