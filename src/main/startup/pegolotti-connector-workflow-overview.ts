import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type { PegolottiSupplier } from '../../shared/pegolotti'
import type { ConnectorWorkflowSummary } from '../../shared/pegolotti-connector-workflow'
import { readConnectorWorkflowSummary } from '../pegolotti/connector-workflow-plan'
import type { PegolottiConnectorActivationStore } from '../pegolotti/database-worker/connector-storage-client'

export async function readConnectorWorkflowOverview(input: {
  taskId: string
  origin: string
  dispatchId: string | null
  store: PegolottiConnectorActivationStore
  receipt: PegolottiConnectorReceipt | null
  current: () => void
  readImport: (
    supplierId: string
  ) => Promise<{ catalogue: PegolottiCatalogueState; supplier?: PegolottiSupplier }>
}): Promise<ConnectorWorkflowSummary | null> {
  const record = await input.store.readWorkflow(input.taskId, input.origin)
  input.current()
  if (!record || record.owner.dispatchId !== input.dispatchId) {
    return null
  }
  const summary = readConnectorWorkflowSummary(record)
  if (input.receipt?.status !== 'activated') {
    return summary
  }
  const activation = summary.steps.find((step) => step.phase === 'activer')
  if (activation) {
    Object.assign(activation, { state: 'verified', blockedBy: [], proofKind: 'native-activation' })
    delete activation.diagnosticCode
  }
  const imported = summary.steps.find((step) => step.phase === 'importer')
  if (!imported) {
    return summary
  }
  const { catalogue, supplier } = await input.readImport(input.receipt.supplierId)
  input.current()
  if (catalogue.status === 'complete' && supplier?.status === 'done' && supplier.lastSyncedAt) {
    Object.assign(imported, { state: 'verified', blockedBy: [], proofKind: 'native-import' })
    delete imported.diagnosticCode
  } else {
    Object.assign(imported, {
      state:
        catalogue.status === 'failed' || supplier?.status === 'failed' ? 'needs-fix' : 'running',
      blockedBy: [],
      diagnosticCode:
        catalogue.status === 'failed'
          ? 'catalogue-import-failed'
          : supplier?.status === 'failed'
            ? 'documents-import-failed'
            : 'initial-import-pending'
    })
  }
  return summary
}
