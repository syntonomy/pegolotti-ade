import { useAppStore } from '@/store'
import { shouldAutoCreateInitialTerminal } from '@/lib/workspace/activation/initial-surface/initial-terminal'
import { hasSplitLandingGroup } from '@/store/slices/tabs/split-landing-groups'
import { getWorkspaceClientCreationActionPolicy } from '../../creation/surface-policy/client-creation-action-policy'

/** Automatic default-surface creation; a waiting split chooser is the surface the user left. Recovery inventory keeps the plain count. */
export function shouldSeedDefaultSurface(
  worktreeId: string,
  renderableTabCount: number,
  hasPersistedTerminalState = false
): boolean {
  const state = useAppStore.getState()
  return (
    getWorkspaceClientCreationActionPolicy(state, worktreeId).terminal.state === 'enabled' &&
    shouldAutoCreateInitialTerminal(renderableTabCount, hasPersistedTerminalState) &&
    !hasSplitLandingGroup(state, worktreeId)
  )
}
