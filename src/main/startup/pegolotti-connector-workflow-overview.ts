import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type { PegolottiSupplier } from '../../shared/pegolotti'
import type { ConnectorWorkflowSummary } from '../../shared/pegolotti-connector-workflow'
import {
  connectorWorkflowRole,
  readConnectorWorkflowSummary
} from '../pegolotti/connector-workflow-plan'
import type { PegolottiConnectorActivationStore } from '../pegolotti/database-worker/connector-storage-client'
import { rejectConnectorWorkflowActivation } from '../pegolotti/connector-workflow-invalidation'

export function connectorInitialImportProgress(
  catalogue: PegolottiCatalogueState,
  supplier: PegolottiSupplier | undefined
) {
  const complete =
    catalogue.status === 'complete' && supplier?.status === 'done' && supplier.lastSyncedAt
  const code =
    catalogue.status === 'failed'
      ? 'catalogue-import-failed'
      : supplier?.status === 'failed'
        ? 'documents-import-failed'
        : 'initial-import-pending'
  return {
    status: complete
      ? ('complete' as const)
      : code === 'initial-import-pending'
        ? ('running' as const)
        : ('failed' as const),
    catalogue: catalogue.status,
    documents: supplier?.status ?? 'pending',
    ...(supplier?.lastSyncedAt && { lastSyncedAt: supplier.lastSyncedAt }),
    ...(!complete && { code })
  }
}

export async function readConnectorWorkflowOverview(input: {
  taskId: string
  origin: string
  dispatchId: string | null
  store: Pick<PegolottiConnectorActivationStore, 'readWorkflow'>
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
  if (input.receipt?.status === 'rejected') {
    rejectConnectorWorkflowActivation(summary, input.receipt)
    return summary
  }
  if (input.receipt?.status !== 'activated') {
    return summary
  }
  if (input.receipt.portalProof?.protocol === 'easycmd') {
    connectorWorkflowRole(summary, 'account')
    connectorWorkflowRole(summary, 'catalogue')
    summary.steps = summary.steps.filter(
      ({ phase }) => phase !== 'construire' && phase !== 'recette-fictive'
    )
    summary.roles = summary.roles.map((role) => ({
      ...role,
      steps: role.steps.filter(({ phase }) => summary.steps.some((step) => step.phase === phase))
    }))
    const observedSteps = [
      ...summary.steps,
      ...summary.roles
        .filter(
          ({ role, implementation }) =>
            implementation === 'native' && (role === 'account' || role === 'catalogue')
        )
        .flatMap(({ steps }) => steps)
    ]
    for (const [phase, proofKind] of [
      ['decouvrir', 'native-observation'],
      ['recette-portail', 'native-read']
    ] as const) {
      for (const step of observedSteps.filter((step) => step.phase === phase)) {
        Object.assign(step, { state: 'verified', blockedBy: [], proofKind })
        delete step.diagnosticCode
      }
    }
    delete summary.recovery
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
  const progress = connectorInitialImportProgress(catalogue, supplier)
  if (progress.status === 'complete') {
    Object.assign(imported, { state: 'verified', blockedBy: [], proofKind: 'native-import' })
    delete imported.diagnosticCode
  } else {
    Object.assign(imported, {
      state: progress.status === 'failed' ? 'needs-fix' : 'running',
      blockedBy: [],
      diagnosticCode: progress.code
    })
  }
  return summary
}
