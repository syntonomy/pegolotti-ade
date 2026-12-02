import { buildLinearWorkspaceSource } from '../../../../shared/new-workspace/workspace-source'
import type { LinkedWorkItemSummary } from '@/lib/workspace/creation/new-workspace'
import { getLinearIssueWorkspaceName } from '../../../../shared/workspace/naming/workspace-name'
import type { AppState } from '../../store/types'
import { readPegolottiWorkspaceToolsEnabled } from '@/app-shell/use-pegolotti-expert-mode'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'

type NewWorkspaceShortcutModalData = {
  telemetrySource: 'shortcut'
  prefilledName?: string
  linkedWorkItem?: LinkedWorkItemSummary
}

export function buildNewWorkspaceShortcutModalData(
  state: Pick<AppState, 'activeView' | 'taskPageData'>
): NewWorkspaceShortcutModalData {
  const linearIssue =
    state.activeView === 'tasks' ? (state.taskPageData.openLinearIssue ?? null) : null
  if (!linearIssue) {
    return { telemetrySource: 'shortcut' }
  }

  return {
    telemetrySource: 'shortcut',
    prefilledName: getLinearIssueWorkspaceName(linearIssue),
    // Cmd+N from a Linear issue mirrors its Start-workspace action with source context.
    linkedWorkItem: buildLinearWorkspaceSource(linearIssue)
  }
}

export function openNewWorkspaceFromShortcut(
  state: Pick<AppState, 'activeModal' | 'modalData' | 'activeView' | 'taskPageData' | 'openModal'>
): void {
  const guided = typeof window !== 'undefined' && !readPegolottiWorkspaceToolsEnabled()
  if (
    state.activeModal === 'new-workspace-composer' &&
    guided === (state.modalData?.preset === 'pegolotti-mission')
  ) {
    return
  }
  if (guided) {
    requestPegolottiNavigation({ destination: 'workspaces' })
    state.openModal('new-workspace-composer', { preset: 'pegolotti-mission' })
    return
  }
  state.openModal('new-workspace-composer', buildNewWorkspaceShortcutModalData(state))
}
