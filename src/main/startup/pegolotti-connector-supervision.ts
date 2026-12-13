import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { startPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { startConnectorWorkflowRecovery } from './pegolotti-connector-workflow-recovery'

// Wires recovery here so activation does not import the modules that read it back.
export function startPegolottiConnectorSupervision(
  profileId: string,
  logs: PegolottiLogStore,
  onActivated: () => void,
  onReceipt?: (receipt: PegolottiConnectorReceipt) => void
): void {
  startPegolottiConnectorActivation(
    profileId,
    logs,
    startConnectorWorkflowRecovery,
    onActivated,
    onReceipt
  )
}
