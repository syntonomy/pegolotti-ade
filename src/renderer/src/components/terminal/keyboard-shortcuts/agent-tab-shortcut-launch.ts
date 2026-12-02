import { toast } from 'sonner'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'

import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { translate } from '@/i18n/i18n'
import { selectFloatingWorkspacePanelVisible } from '@/store/workspaces/floating/floating-workspace-panel-selector'
import { useAppStore } from '../../../store/index'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import {
  captureAgentTabLaunchContext,
  type AgentTabLaunchContext
} from '../../../lib/agent-session/launch/pane/agent-tab-launch-context'
import {
  resolveTerminalAgentTabShortcut,
  type TerminalAgentTabShortcut
} from './terminal-agent-tab-shortcut'
import { getDetectionTargetIdentityForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { createFloatingWorkspaceTerminalTab } from '@/components/floating-terminal/workspace/floating-workspace-tab-creation'
import { readPegolottiWorkspaceToolsEnabled } from '@/app-shell/use-pegolotti-expert-mode'
import type { KeybindingActionId } from '../../../../../shared/keybindings/types'

export function handleAgentTabShortcut({
  event,
  activeWorktreeId,
  floatingWorkspaceFocused,
  keybindings,
  matchShortcut,
  notifyTerminalCapture,
  openTerminal
}: Pick<Parameters<typeof resolveTerminalAgentTabShortcut>[0], 'keybindings' | 'matchShortcut'> & {
  event: KeyboardEvent
  activeWorktreeId: string
  floatingWorkspaceFocused: boolean
  notifyTerminalCapture: (actionId: KeybindingActionId) => void
  openTerminal: () => void
}): boolean {
  const shortcut = resolveTerminalAgentTabShortcut({
    activeWorktreeId: floatingWorkspaceFocused ? FLOATING_TERMINAL_WORKTREE_ID : activeWorktreeId,
    keybindings,
    matchShortcut,
    includeTerminal: true
  })
  if (!shortcut.actionId) {
    return false
  }
  event.preventDefault()
  notifyTerminalCapture(shortcut.actionId)
  if (shortcut.actionId === 'tab.newTerminal') {
    if (floatingWorkspaceFocused) {
      void createFloatingWorkspaceTerminalTab(useAppStore.getState())
    } else {
      openTerminal()
    }
  } else if (floatingWorkspaceFocused) {
    launchFloatingWorkspaceAgentShortcut(shortcut)
  } else {
    const target = getDetectionTargetIdentityForWorktree(useAppStore.getState(), activeWorktreeId)
    launchAgentTabShortcut(activeWorktreeId, shortcut, () => {
      const latest = useAppStore.getState()
      return (
        readPegolottiWorkspaceToolsEnabled() &&
        latest.activeWorktreeId === activeWorktreeId &&
        getDetectionTargetIdentityForWorktree(latest, activeWorktreeId) === target
      )
    })
  }
  return true
}

function launchAgentTab(
  worktreeId: string,
  agent: TuiAgent,
  { groupId, focusIntent }: AgentTabLaunchContext
): void {
  launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    focusIntent,
    agent,
    worktreeId,
    groupId,
    launchSource: 'shortcut'
  })
}

/** Launch a resolved new-agent-tab shortcut in the pane it was pressed in, waiting on detection if needed. */
export function launchAgentTabShortcut(
  worktreeId: string,
  { agent, pendingAgent }: Pick<TerminalAgentTabShortcut, 'agent' | 'pendingAgent'>,
  isTargetCurrent: () => boolean
): void {
  const context = captureAgentTabLaunchContext(worktreeId)
  if (agent) {
    launchAgentTab(worktreeId, agent, context)
    return
  }
  void pendingAgent?.then((settledAgent) => {
    // Why: a slow host probe must not open a tab in a pane (or on a host) the user has since left.
    const targetCurrent = isTargetCurrent()
    if (settledAgent && targetCurrent) {
      launchAgentTab(worktreeId, settledAgent, context)
      return
    }
    context.focusIntent.cancel()
    if (targetCurrent) {
      toast.message(
        translate(
          'auto.components.Terminal.5b2c1a9e44',
          'No agent CLI detected — install one or pick a default agent in Settings.'
        )
      )
    }
  })
}

export function launchFloatingWorkspaceAgentShortcut(
  shortcut: Pick<TerminalAgentTabShortcut, 'agent' | 'pendingAgent'>
): void {
  launchAgentTabShortcut(FLOATING_TERMINAL_WORKTREE_ID, shortcut, () =>
    selectFloatingWorkspacePanelVisible(useAppStore.getState())
  )
}
