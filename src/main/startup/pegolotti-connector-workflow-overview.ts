import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type { PegolottiSupplier } from '../../shared/pegolotti'
import type {
  ConnectorWorkflowStep,
  ConnectorWorkflowSummary
} from '../../shared/pegolotti-connector-workflow'
import {
  connectorWorkflowRole,
  readConnectorWorkflowSummary
} from '../pegolotti/connector-workflow-plan'
import type { PegolottiConnectorActivationStore } from '../pegolotti/database-worker/connector-storage-client'
import { rejectConnectorWorkflowActivation } from '../pegolotti/connector-workflow-invalidation'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'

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
  applyConnectorImportProgress(imported, connectorInitialImportProgress(catalogue, supplier))
  return summary
}

type ImportProgress = ReturnType<typeof connectorInitialImportProgress>

function applyConnectorImportProgress(imported: ConnectorWorkflowStep, progress: ImportProgress) {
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
}

/** A complete import is written into the activated dossier, so its step reads verified everywhere. */
export async function settleImportedConnectorWorkflow(input: {
  store: Pick<PegolottiConnectorActivationStore, 'readWorkflow' | 'saveWorkflow'>
  taskId: string
  origin: string
  dispatchId: string
  progress: ImportProgress
  assertCurrent: () => void
}): Promise<boolean> {
  if (input.progress.status !== 'complete') {
    return false
  }
  const record = await input.store.readWorkflow(input.taskId, input.origin)
  input.assertCurrent()
  const activated = record?.steps.some(
    ({ phase, state }) => phase === 'activer' && state === 'verified'
  )
  const imported = record?.steps.find(({ phase }) => phase === 'importer')
  if (!record || !activated || !imported || record.owner.dispatchId !== input.dispatchId) {
    return false
  }
  const before = JSON.stringify(imported)
  const updated = structuredClone(record)
  const step = updated.steps.find(({ phase }) => phase === 'importer')!
  applyConnectorImportProgress(step, input.progress)
  if (JSON.stringify(step) === before) {
    return false
  }
  const saved = await withPegolottiDatabaseAuthority(input.assertCurrent, () =>
    input.store.saveWorkflow(updated, record.revision)
  )
  input.assertCurrent()
  return Boolean(saved)
}
