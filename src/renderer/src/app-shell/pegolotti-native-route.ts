import type { Dispatch, SetStateAction } from 'react'
import { isBotPage } from '@/components/bots/bot-workspace'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { useAppStore } from '@/store'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { isProductPage, type PegolottiVisibleRoute } from './pegolotti-navigation-intent'

export function bindPegolottiNativeRoute(
  expertMode: boolean,
  showSettings: () => void,
  setVisibleRoute: Dispatch<SetStateAction<PegolottiVisibleRoute>>
): () => void {
  return useAppStore.subscribe((next, previous) => {
    if (!next.persistedUIReady || !previous.persistedUIReady) {
      return
    }
    const changedView = next.activeView !== previous.activeView
    const changedWorktree = next.activeWorktreeId !== previous.activeWorktreeId
    const profileChanged = next.activeOrcaProfileId !== previous.activeOrcaProfileId
    if (profileChanged) {
      setVisibleRoute({ surface: 'assistant', extensionsOrigin: null })
      return
    }
    if (changedView && next.activeView === 'settings') {
      showSettings()
      return
    }
    if (changedView && previous.activeView === 'settings') {
      setVisibleRoute((current) =>
        current.surface === 'settings'
          ? {
              ...current,
              surface:
                !expertMode && current.settingsOrigin === 'native'
                  ? 'assistant'
                  : (current.settingsOrigin ?? 'assistant'),
              settingsOrigin: undefined
            }
          : current
      )
      return
    }
    const pendingWorkspace =
      next.activePendingCreationId != null &&
      next.activePendingCreationId !== previous.activePendingCreationId
    if (!changedView && !changedWorktree && !pendingWorkspace) {
      return
    }
    const worktreeId = next.activeView === 'terminal' ? next.activeWorktreeId : null
    const chat = Boolean(
      worktreeId && (isBotPage(worktreeId) || botOfHomeWorkspace(readBotGroups(), worktreeId))
    )
    setVisibleRoute((current) => {
      const dock = current.assistantDock
      const assistantDock =
        changedWorktree && dock?.worktreeId !== next.activeWorktreeId ? undefined : dock
      if (next.activeView === 'automations') {
        return { surface: 'automations', extensionsOrigin: null, assistantDock }
      }
      if (next.activeView === 'terminal' && current.surface === 'assistant' && !pendingWorkspace) {
        return current
      }
      if (expertMode) {
        if (next.activeView === 'terminal' && current.surface === 'workspaces') {
          return current
        }
        if (next.activeView === 'terminal' && chat) {
          return isProductPage(current.surface)
            ? { ...current, assistantDock }
            : { surface: 'store', extensionsOrigin: null, assistantDock }
        }
        return { surface: 'native', extensionsOrigin: null, assistantDock }
      }
      if (current.surface === 'automations') {
        return { surface: 'store', extensionsOrigin: null, assistantDock }
      }
      return assistantDock === dock ? current : { ...current, assistantDock }
    })
  })
}
