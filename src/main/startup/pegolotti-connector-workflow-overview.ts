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
  // A partial run with no pending document retry is final: its notice explains what is missing.
  const recovering = supplier?.status === 'partial' && supplier.documentRecoveryPending
  const settled = supplier?.status === 'done' || (supplier?.status === 'partial' && !recovering)
  const complete = catalogue.status === 'complete' && settled && supplier?.lastSyncedAt
  const code =
    catalogue.status === 'failed'
      ? 'catalogue-import-failed'
      : supplier?.status === 'failed'
        ? 'documents-import-failed'
        : recovering
          ? 'documents-recovery-scheduled'
          : 'initial-import-pending'
  return {
    status: complete
      ? ('complete' as const)
      : code === 'catalogue-import-failed' || code === 'documents-import-failed'
        ? ('failed' as const)
        : ('running' as const),
    catalogue: catalogue.status,
    documents: supplier?.status ?? 'pending',
    ...(supplier?.lastSyncedAt && { lastSyncedAt: supplier.lastSyncedAt }),
    ...(!complete && { code }),
    ...(complete && supplier?.status === 'partial' && supplier.error && { note: supplier.error })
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
    const draft =
      input.receipt.portalProof.orderEntry === 'editable-draft' &&
      input.receipt.portalProof.orderDraft?.cart.restored === true
    const nativeRoles = draft
      ? ['account', 'catalogue', 'cart', 'cartChange']
      : ['account', 'catalogue']
    connectorWorkflowRole(summary, 'account')
    connectorWorkflowRole(summary, 'catalogue')
    connectorWorkflowRole(summary, 'cart')
    if (draft) {
      connectorWorkflowRole(summary, 'cartChange')
    }
    summary.steps = summary.steps.filter(
      ({ phase }) => phase !== 'construire' && phase !== 'recette-fictive'
    )
    summary.roles = summary.roles.map((role) => ({
      ...role,
      steps: nativeRoles.includes(role.role)
        ? role.steps.filter(({ phase }) => summary.steps.some((step) => step.phase === phase))
        : role.steps
    }))
    const observedSteps = [
      ...summary.steps,
      ...summary.roles
        .filter(
          ({ role, implementation }) => implementation === 'native' && nativeRoles.includes(role)
        )
        .flatMap(({ steps }) => steps)
    ]
    for (const [phase, proofKind] of [
      ['decouvrir', 'native-observation'],
      ['recette-portail', 'native-read']
    ] as const) {
      for (const step of observedSteps.filter((step) => step.phase === phase)) {
        const cart = summary.roles.some(
          (role) =>
            (role.role === 'cart' || role.role === 'cartChange') && role.steps.includes(step)
        )
        Object.assign(step, {
          state: 'verified',
          blockedBy: [],
          proofKind: cart && phase === 'recette-portail' ? 'native-cart' : proofKind
        })
        delete step.diagnosticCode
      }
    }
    if (!draft) {
      for (const step of [
        summary.steps.find(({ phase }) => phase === 'decouvrir'),
        summary.roles
          .find(({ role }) => role === 'cart')
          ?.steps.find(({ phase }) => phase === 'decouvrir')
      ]) {
        if (step) {
          Object.assign(step, {
            state: 'needs-fix',
            blockedBy: [],
            diagnosticCode: 'order-workflow-unverified'
          })
          delete step.proofKind
        }
      }
    }
  }
  delete summary.recovery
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
    if (progress.documents === 'partial') {
      imported.diagnosticCode = 'documents-partial'
    } else {
      delete imported.diagnosticCode
    }
  } else {
    Object.assign(imported, {
      state: progress.status === 'failed' ? 'needs-fix' : 'running',
      blockedBy: [],
      diagnosticCode: progress.code
    })
  }
  return summary
}
