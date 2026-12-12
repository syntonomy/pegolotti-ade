import {
  isPegolottiAutomatedSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { readSupplierAutomation } from '../pegolotti/supplier-automation'
import type { SupplierReconnection } from '../pegolotti/supplier-connection'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiSupplierReconnectNotice } from './pegolotti-supplier-automatic-sign-in'

/** On each supplier change: the owner's sign-in notice, and any skipped read worth running again. */
export function followPegolottiSupplierReconnection(
  profileId: string,
  reconnection: () => SupplierReconnection | undefined,
  portalOrigin: (id: PegolottiLiveSupplierId) => string | null
): (id: PegolottiSupplierId) => void {
  const resume = followPegolottiSupplierRunResumption(profileId, reconnection)
  return (id) => {
    resume(id)
    publishPegolottiSupplierReconnectNotice(profileId, id, reconnection(), portalOrigin)
  }
}

/**
 * A scheduled read skipped because the supplier was signed out runs once more when the supplier
 * is connected again, as long as it is still within its automation's grace window.
 */
function followPegolottiSupplierRunResumption(
  profileId: string,
  reconnection: () => SupplierReconnection | undefined
): (id: PegolottiSupplierId) => void {
  const connected = new Set<PegolottiSupplierId>()
  const resumed = new Set<string>()
  return (id) => {
    if (reconnection()?.status(id) !== 'connected') {
      connected.delete(id)
      return
    }
    if (connected.has(id)) {
      return
    }
    connected.add(id)
    const { store, automations } = state
    if (
      !store?.isPegolottiDesktopProfile() ||
      !automations ||
      state.activeOrcaProfile?.profile.id !== profileId ||
      !isPegolottiAutomatedSupplierId(id)
    ) {
      return
    }
    for (const scope of [undefined, 'promotions'] as const) {
      const automation = readSupplierAutomation(store, id, scope)
      if (!automation?.enabled) {
        continue
      }
      const latest = store
        .listAutomationRuns(automation.id)
        .reduce<AutomationRun | undefined>(
          (found, run) => (!found || run.createdAt > found.createdAt ? run : found),
          undefined
        )
      if (
        !latest ||
        latest.status !== 'skipped_needs_interactive_auth' ||
        latest.trigger !== 'scheduled' ||
        resumed.has(latest.id) ||
        Date.now() - latest.scheduledFor > automation.missedRunGraceMinutes * 60_000
      ) {
        continue
      }
      resumed.add(latest.id)
      void automations.runNow(automation.id).catch((error: unknown) => {
        console.warn('[pegolotti] Relevé fournisseur non relancé après reconnexion.', error)
      })
    }
  }
}
