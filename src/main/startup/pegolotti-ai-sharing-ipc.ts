import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { translateMain } from '../i18n/main-i18n'
import { pegolottiAiReportDraft } from '../pegolotti/ai-report-draft'
import {
  PEGOLOTTI_AI_DISCLOSURE_VERSION,
  type PegolottiAiSharingScope,
  type PegolottiAiSharingDecision
} from '../../shared/pegolotti-ai-sharing'
import {
  pegolottiAiSharingLaunchSettingsFingerprint,
  readPegolottiAiSharingStatus
} from '../pegolotti/ai-sharing-authorization'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import type { Store } from '../persistence/loading-store/store'
import { registerPegolottiAccessSetupIpc } from './pegolotti-access-setup-ipc'
import { wakePegolottiAgentQueueRecovery } from './pegolotti-agent-queue-recovery-schedule'

const decisionRevisions = new WeakMap<Store, Map<string, number>>()

function saveDecision(store: Store, decision: PegolottiAiSharingDecision) {
  const consents = Object.fromEntries(
    Object.entries(store.getSettings().pegolottiAiSharingConsents ?? {}).filter(
      ([key]) => key !== decision.destinationKey
    )
  )
  if (decision.allowed) {
    consents[decision.destinationKey] = {
      disclosureVersion: PEGOLOTTI_AI_DISCLOSURE_VERSION,
      grantedAt: new Date().toISOString()
    }
  }
  store.updateSettings({ pegolottiAiSharingConsents: consents }, { notifyListeners: true })
  return store.flushPendingOrThrowAsync()
}

function requireScope(event: IpcMainInvokeEvent, scope: PegolottiAiSharingScope) {
  requirePegolottiMainWindow(event)
  if (
    !scope ||
    scope.profileId !== requirePegolottiActiveProfile() ||
    typeof scope.agent !== 'string' ||
    scope.agent.length > 128 ||
    (scope.hostId !== undefined && typeof scope.hostId !== 'string') ||
    (scope.sessionId !== undefined && typeof scope.sessionId !== 'string') ||
    (scope.workspaceId !== undefined && typeof scope.workspaceId !== 'string')
  ) {
    throw new Error('pegolotti_ai_sharing_invalid_scope')
  }
  const { store, runtime } = state
  if (!store?.isPegolottiDesktopProfile() || !runtime) {
    throw new Error('pegolotti_ai_sharing_profile_unavailable')
  }
  return { store, runtime }
}

export function registerPegolottiAiSharingIpc(): void {
  registerPegolottiAccessSetupIpc()
  ipcMain.handle('pegolotti:aiSharing:prepareReport', async (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    if (!state.store?.isPegolottiDesktopProfile()) {
      throw new Error('pegolotti_ai_sharing_profile_unavailable')
    }
    const url = pegolottiAiReportDraft(
      input,
      translateMain('pegolotti.aiReport.subject', 'Pegolotti — report inappropriate AI content')
    )
    try {
      await shell.openExternal(url)
    } catch {
      throw new Error('pegolotti_ai_report_draft_unavailable')
    }
  })
  ipcMain.handle('pegolotti:aiSharing:read', async (event, scope: PegolottiAiSharingScope) => {
    const { store, runtime } = requireScope(event, scope)
    const context = await runtime.pegolottiAiSharingContext(scope)
    const status = await readPegolottiAiSharingStatus(scope.profileId, context, store.getSettings())
    requireScope(event, scope)
    if (state.store !== store || state.runtime !== runtime) {
      throw new Error('pegolotti_ai_sharing_profile_changed')
    }
    return status
  })

  ipcMain.handle('pegolotti:aiSharing:set', async (event, decision: PegolottiAiSharingDecision) => {
    const { store, runtime } = requireScope(event, decision)
    if (typeof decision.allowed !== 'boolean' || typeof decision.destinationKey !== 'string') {
      throw new Error('pegolotti_ai_sharing_invalid_decision')
    }
    const revisions = decisionRevisions.get(store) ?? new Map<string, number>()
    decisionRevisions.set(store, revisions)
    const decisionKey = JSON.stringify([decision.profileId, decision.destinationKey])
    const revision = (revisions.get(decisionKey) ?? 0) + 1
    revisions.set(decisionKey, revision)
    // Withdrawal fences active and queued sends before any provider discovery can wait.
    if (!decision.allowed) {
      await saveDecision(store, decision)
    }
    const settings = store.getSettings()
    const fingerprint = pegolottiAiSharingLaunchSettingsFingerprint(settings)
    const context = await runtime.pegolottiAiSharingContext(decision)
    const status = await readPegolottiAiSharingStatus(decision.profileId, context, settings)
    requireScope(event, decision)
    if (revisions.get(decisionKey) !== revision) {
      throw new Error('pegolotti_ai_sharing_decision_superseded')
    }
    if (
      state.store !== store ||
      state.runtime !== runtime ||
      pegolottiAiSharingLaunchSettingsFingerprint(store.getSettings()) !== fingerprint ||
      (decision.allowed &&
        (!status.canAuthorize || status.destinationKey !== decision.destinationKey))
    ) {
      throw new Error('pegolotti_ai_sharing_destination_changed')
    }
    if (decision.allowed) {
      await saveDecision(store, decision)
      wakePegolottiAgentQueueRecovery('sharing')
    }
    return {
      ...status,
      allowed: decision.destinationKey === status.destinationKey ? decision.allowed : status.allowed
    }
  })
}
