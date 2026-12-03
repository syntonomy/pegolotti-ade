import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { StartPegolottiPromotionRun } from '../bots/pegolotti-promotion-run-tool'
import {
  supplierCollectionStatus,
  type PegolottiSupplierCollectionOperations,
  type StartPegolottiSupplierCollection
} from '../bots/pegolotti-supplier-collection-tools'
import { getPegolottiServiceForProfile, runPegolottiSupplierNow } from './pegolotti-profile-service'
import { readNativeSupplierCollectionHistory } from '../pegolotti/supplier-collection-now'
import { readSupplierAutomation } from '../pegolotti/supplier-automation'
import { mainProcessState as state } from './main-process-state'

function readPegolottiSupplierAutomationForAgent(
  profileId: string,
  supplierId: PegolottiLiveSupplierId
) {
  const service = getPegolottiServiceForProfile(profileId)
  if (!service.liveSupplierIds().includes(supplierId)) {
    throw new Error('Ce fournisseur est indisponible dans le profil actif.')
  }
  return readNativeSupplierCollectionHistory(state.store, supplierId)
}

async function startPegolottiSupplierCollectionForAgent(
  profileId: string,
  supplierId: PegolottiLiveSupplierId,
  signal: AbortSignal,
  assertMandate: () => void
): ReturnType<StartPegolottiSupplierCollection> {
  signal.throwIfAborted()
  assertMandate()
  const service = getPegolottiServiceForProfile(profileId)
  const { supplier } = await service.readSupplierAutomation(supplierId)
  signal.throwIfAborted()
  assertMandate()
  if (
    service !== getPegolottiServiceForProfile(profileId) ||
    !service.liveSupplierIds().includes(supplierId)
  ) {
    throw new Error('Ce fournisseur est indisponible dans le profil actif.')
  }
  const supplierName = supplier.name
  if (!service.supportsSupplierCollection(supplierId)) {
    return { kind: 'unavailable', reason: 'collection', supplierName }
  }
  if (supplier.connectionStatus !== 'connected') {
    return { kind: 'unavailable', reason: 'connection', supplierName }
  }
  const started = await runPegolottiSupplierNow(profileId, supplierId)
  assertMandate()
  if (started.kind === 'automation') {
    return started
  }
  const recorded = started.snapshot.suppliers.find(({ id }) => id === supplierId)
  if (!recorded) {
    throw new Error('Le relevé de ce fournisseur est indisponible.')
  }
  return { kind: 'local', supplier: supplierCollectionStatus(recorded) }
}

export function supplierCollectionOperationsForAgent(
  profileId: string,
  canRead: (supplierId: PegolottiLiveSupplierId) => boolean
): PegolottiSupplierCollectionOperations {
  const assertMandate = (supplierId: PegolottiLiveSupplierId) => {
    if (!canRead(supplierId)) {
      throw new Error('Cet agent n’a plus accès à ce fournisseur.')
    }
  }
  return {
    start: (supplierId, signal) =>
      startPegolottiSupplierCollectionForAgent(profileId, supplierId, signal, () =>
        assertMandate(supplierId)
      ),
    readNative: (supplierId) => {
      assertMandate(supplierId)
      return readPegolottiSupplierAutomationForAgent(profileId, supplierId)
    }
  }
}

export function startPegolottiPromotionRunForAgent(
  profileId: string,
  canRead: (supplierId: PegolottiLiveSupplierId) => boolean
): StartPegolottiPromotionRun {
  return async (id, signal) => {
    signal.throwIfAborted()
    const service = getPegolottiServiceForProfile(profileId)
    const { runtime, store } = state
    const isCurrent = () =>
      state.runtime === runtime &&
      state.store === store &&
      getPegolottiServiceForProfile(profileId) === service &&
      canRead(id) &&
      !signal.aborted
    if (!isCurrent()) {
      throw new Error('Le profil ou les droits de cet agent ont changé.')
    }
    const automation = store && readSupplierAutomation(store, id, 'promotions')
    if (
      !runtime ||
      !automation ||
      !service.liveSupplierIds().includes(id) ||
      automation.executionTargetType !== 'local' ||
      (automation.runContext?.hostId && automation.runContext.hostId !== LOCAL_EXECUTION_HOST_ID)
    ) {
      return null
    }
    const run = await runtime.runAutomationNow(automation.id)
    if (!isCurrent() || run.automationId !== automation.id) {
      throw new Error('L’occurrence ne correspond pas au relevé de ce fournisseur.')
    }
    return { id: run.id, automationId: run.automationId, status: run.status }
  }
}
