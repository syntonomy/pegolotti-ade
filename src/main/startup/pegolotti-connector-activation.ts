import { join } from 'node:path'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { PegolottiConnectorActivationStore } from '../pegolotti/connector-activation-store'
import { readPegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-registration'
import { followPegolottiConnectorActivations } from '../pegolotti/connector-candidate-activation'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { getConnectorPortalDiscovery } from '../pegolotti/connector-portal-onboarding'
import { verifyPersistedConnectorPrestaShopDocuments } from '../pegolotti/connector-document-observation'
import type { PegolottiMaintenanceCoordinator } from '../pegolotti/incident-orchestration'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import { SupplierLoginRequired } from '../pegolotti/supplier-adapter'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'

let activation:
  | {
      runtime: OrcaRuntimeService
      profileId: string
      service: ReturnType<typeof followPegolottiConnectorActivations>
    }
  | undefined

export function pegolottiConnectorStoreForProfile(
  profileId: string
): PegolottiConnectorActivationStore {
  return new PegolottiConnectorActivationStore(pegolottiConnectorDirectoryForProfile(profileId))
}

export function pegolottiConnectorDirectoryForProfile(profileId: string): string {
  return join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
}

export function readPegolottiConnectorCoordinators(
  profileId: string,
  logs: PegolottiLogStore
): PegolottiMaintenanceCoordinator[] {
  const authoring = readPegolottiConnectorCoordinator(
    pegolottiConnectorDirectoryForProfile(profileId)
  )
  const { coordinator: legacy } = logs.maintenance()
  return [authoring, legacy].filter((coordinator) => coordinator !== null)
}

export function stopPegolottiConnectorActivation(): void {
  activation?.service.stop()
  activation = undefined
}

export function startPegolottiConnectorActivation(
  profileId: string,
  logs: PegolottiLogStore,
  onActivated: () => void,
  onReceipt?: (receipt: PegolottiConnectorReceipt) => void
): void {
  const runtime = state.runtime
  if (!runtime || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  if (activation?.runtime === runtime && activation.profileId === profileId) {
    return
  }
  stopPegolottiConnectorActivation()
  const service = followPegolottiConnectorActivations({
    runtime,
    store: pegolottiConnectorStoreForProfile(profileId),
    coordinator: () =>
      state.runtime === runtime && state.activeOrcaProfile?.profile.id === profileId
        ? readPegolottiConnectorCoordinators(profileId, logs)
        : [],
    async verifyPrestaShopDocuments(taskId, manifest, isCurrent) {
      const orders = manifest.routes.orders
      const request = readPegolottiConnectorTaskRequest(runtime, taskId)
      if (!request || !orders || !isCurrent()) {
        return false
      }
      const discovery = getConnectorPortalDiscovery(profileId, taskId)
      try {
        const evidence = discovery
          ? await discovery.verifyPrestaShopDocuments(manifest.routes.account, orders, isCurrent)
          : await verifyPersistedConnectorPrestaShopDocuments(
              { ...request, profileId },
              manifest.routes.account,
              orders,
              isCurrent
            )
        return (
          isCurrent() &&
          (manifest.invoiceImport?.mode !== 'portal' || evidence.invoices === 'verified')
        )
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          return undefined
        }
        throw error
      }
    },
    onReceipt: (receipt) => {
      if (receipt.status === 'activated') {
        onActivated()
      }
      onReceipt?.(receipt)
    }
  })
  activation = { runtime, profileId, service }
}

export function refreshPegolottiConnectorActivation(): void {
  activation?.service.refresh()
}

export function readPegolottiConnectorActivation(taskId: string) {
  return activation?.service.status(taskId) ?? null
}

export async function activatePegolottiEasyCmdConnector(
  profileId: string,
  taskId: string,
  dispatchId: string,
  isCurrent: () => boolean
): Promise<boolean> {
  const lease = activation
  const discovery = getConnectorPortalDiscovery(profileId, taskId)
  return lease?.profileId === profileId && discovery
    ? lease.service.activateEasyCmd(
        taskId,
        dispatchId,
        discovery,
        () => activation === lease && isCurrent()
      )
    : false
}
