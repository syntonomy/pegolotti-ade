import type { AutomationService } from '../../automations/automation-service'
import { createRuntimeAutomationService } from '../../automations/runtime-automation-service'
import { mainProcessState as state } from '../main-process-state'
import { isOrcadSidecarLaunch } from '../../window/activation/foreground-activation-policy'
import {
  dispatchPegolottiSupplierCollection,
  preparePegolottiSupplierAutomations
} from '../pegolotti-ipc'

export async function initializeMainProcessAutomations(): Promise<AutomationService> {
  const store = state.store
  const runtime = state.runtime
  const claudeUsage = state.claudeUsage
  const codexUsage = state.codexUsage
  if (!store || !runtime || !claudeUsage || !codexUsage) {
    throw new Error('Runtime and usage stores must be initialized before automations')
  }
  let supplierActions =
    store.isPegolottiDesktopProfile() && !state.isServeMode && !isOrcadSidecarLaunch()
  if (supplierActions) {
    try {
      await preparePegolottiSupplierAutomations(store)
    } catch (error) {
      console.warn('[pegolotti] Impossible de finaliser la migration du suivi fournisseur.', error)
      supplierActions = store.listAutomations().some((automation) => automation.action)
    }
  }
  const service = createRuntimeAutomationService({
    store,
    runtime,
    claudeUsage,
    codexUsage,
    // Remote clients mirror schedules; only server processes execute remote_host_service ownership.
    allowRemoteHostScheduling: state.isServeMode,
    actionDispatcher: supplierActions ? dispatchPegolottiSupplierCollection : undefined
  })
  state.automations = service
  return service
}
