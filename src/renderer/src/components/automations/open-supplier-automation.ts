import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { listAutomationsForTarget } from './hosts/automation-host-client'

export async function findLocalSupplierAutomation(
  supplierId: PegolottiLiveSupplierId,
  scope?: 'promotions',
  automationId?: string
) {
  const automations = await listAutomationsForTarget({ kind: 'local' })
  return automations.find(
    ({ id, action, executionTargetType }) =>
      action?.kind === 'supplier-collection' &&
      action.supplierId === supplierId &&
      action.scope === scope &&
      executionTargetType === 'local' &&
      (!automationId || id === automationId)
  )
}

export async function openSupplierAutomation(
  supplierId: PegolottiLiveSupplierId,
  scope?: 'promotions',
  focus?:
    | { profileId: string; automationId: string; runId?: string }
    | { profileId: string; automationId?: never; runId: string }
): Promise<boolean> {
  const profileId = focus?.profileId ?? useAppStore.getState().activeOrcaProfileId
  const inProfile = () => {
    const store = useAppStore.getState()
    return !store.orcaProfileSwitching && store.activeOrcaProfileId === profileId
  }
  if (!inProfile()) {
    return false
  }
  const collection = await findLocalSupplierAutomation(
    supplierId,
    scope,
    focus?.automationId
  ).catch(() => undefined)
  if (!inProfile() || (focus && !collection)) {
    return false
  }
  const store = useAppStore.getState()
  store.setPendingAutomationRunNavigation(
    collection
      ? {
          automationId: collection.id,
          runId: focus?.runId ?? null,
          hostId: LOCAL_EXECUTION_HOST_ID
        }
      : null
  )
  if (!requestPegolottiNavigation({ destination: 'automations' })) {
    store.openAutomationsPage()
  }
  return true
}
