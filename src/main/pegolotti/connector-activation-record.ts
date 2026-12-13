import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { PegolottiConnectorId, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  pegolottiConnectorRecipeProofSchema,
  pegolottiEasyCmdPortalProofSchema,
  type PegolottiConnectorRecipeProof,
  type PegolottiEasyCmdPortalProof
} from '../../shared/pegolotti-connector-recipe-proof'
import type {
  PegolottiConnectorReceipt,
  PegolottiConnectorRejection
} from '../../shared/pegolotti-maintenance-validation'
import { isGeneratedId } from '../runtime/orchestration/db/generated-id'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type Database from '../sqlite/sync-database'
import { readConnectorDocumentRecoveries } from './connector-document-recoveries'
import {
  connectorDeliveryManifestSchema,
  type ConnectorDeliveryManifest
} from './connector-delivery-manifest'
import { easyCmdActivationKey, easyCmdActivationVersion } from './connector-easycmd-activation'
import type { SupplierDocumentOperation } from './supplier-adapter'
import { pegolottiConnectorRecipeDiagnosticSchema } from '../../shared/pegolotti-connector-recipe-diagnostic'

type ConnectorDocumentRecovery = { runId: string; operation: SupplierDocumentOperation }
export type ConnectorActivationProof = PegolottiConnectorRecipeProof | PegolottiEasyCmdPortalProof

export type ActivatedPegolottiConnector = {
  id: PegolottiLiveSupplierId
  manifest: ConnectorDeliveryManifest
  revision?: number
  /** Earlier revision whose catalogue reading this delivery keeps unchanged. */
  catalogueRevision?: number
  verifiedAccountKey?: string
  documentRecoveries?: readonly ConnectorDocumentRecovery[]
  documentRepair?: true
}

export type ActiveConnectorDelivery = ActivatedPegolottiConnector & {
  dispatchId: string
  commit: string
  activatedAt?: string
}

export function pegolottiConnectorIdForOrigin(origin: string): PegolottiConnectorId {
  return `connector-${createHash('sha256').update(origin).digest('hex').slice(0, 16)}`
}

export function connectorManifestId(manifest: ConnectorDeliveryManifest): PegolottiConnectorId {
  return pegolottiConnectorIdForOrigin(manifest.origin)
}

export function readStoredConnectorManifest(raw: unknown): ConnectorDeliveryManifest | null {
  if (typeof raw !== 'string') {
    return null
  }
  try {
    const parsed = connectorDeliveryManifestSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function isSupplierDocumentOperation(value: unknown): value is SupplierDocumentOperation {
  return value === 'invoice-list' || value === 'orders'
}

export function readActiveConnectorDelivery(
  row: SqliteRow,
  recoveries: readonly SqliteRow[]
): ActiveConnectorDelivery | null {
  if (
    typeof row.origin !== 'string' ||
    typeof row.dispatchId !== 'string' ||
    typeof row.commitHash !== 'string'
  ) {
    return null
  }
  const manifest = readStoredConnectorManifest(row.manifest)
  if (
    manifest?.origin !== row.origin ||
    (manifest.version === 4 && !matchesEasyCmdActivation(manifest, row))
  ) {
    return null
  }
  const proof = readStoredProof(manifest, row.recipeProof)
  const verifiedAccountKey =
    proof?.source === 'fixture' ? proof.liveRead?.accountKey : proof?.accountKey
  const revision = Number(row.revision)
  const documentRecoveries: ConnectorDocumentRecovery[] = []
  let documentRepair = false
  for (const { repairDispatchId, operation } of recoveries) {
    if (
      typeof repairDispatchId !== 'string' ||
      !isGeneratedId(repairDispatchId, 'ctx') ||
      !isSupplierDocumentOperation(operation) ||
      manifest.version === 4 ||
      (operation === 'orders' && manifest.orderSource !== 'portal')
    ) {
      continue
    }
    documentRepair ||= repairDispatchId === row.dispatchId
    documentRecoveries.push({ operation, runId: `connector-repair-${repairDispatchId}` })
  }
  return {
    id: connectorManifestId(manifest),
    manifest,
    ...(revision > 0 && { revision }),
    ...(typeof row.catalogueRevision === 'number' &&
      row.catalogueRevision < revision && { catalogueRevision: row.catalogueRevision }),
    ...(verifiedAccountKey !== undefined && { verifiedAccountKey }),
    ...(documentRecoveries.length > 0 && { documentRecoveries }),
    ...(documentRepair && { documentRepair: true }),
    dispatchId: row.dispatchId,
    commit: row.commitHash,
    ...(typeof row.activatedAt === 'string' && { activatedAt: row.activatedAt })
  }
}

export function activatedReceipt(
  manifest: ConnectorDeliveryManifest,
  commit: string,
  proof?: ConnectorActivationProof
): PegolottiConnectorReceipt {
  const preview =
    manifest.version === 1 || manifest.version === 2 ? manifest.portalPreview : undefined
  return {
    status: 'activated',
    supplierId: connectorManifestId(manifest),
    commit,
    ...(proof?.source === 'fixture' && { recipeProof: proof }),
    ...(proof?.source === 'portal' && { portalProof: proof }),
    ...(preview && {
      portalPreview:
        preview.kind === 'unsupported'
          ? { status: 'unsupported', reason: preview.reason }
          : { status: 'recipe-verified' }
    })
  }
}

function missingRequiredConnectorRecipeProof(
  manifest: ConnectorDeliveryManifest,
  candidateProof?: ConnectorActivationProof
): boolean {
  if (manifest.version === 4) {
    const proof = pegolottiEasyCmdPortalProofSchema.safeParse(candidateProof)
    return (
      !proof.success ||
      Boolean(
        manifest.orderDraft &&
        (proof.data.orderEntry !== 'editable-draft' || !proof.data.orderDraft?.cart.restored)
      )
    )
  }
  const proof = candidateProof?.source === 'fixture' ? candidateProof : undefined
  if (manifest.checkout && !isDeepStrictEqual(manifest.checkout, proof?.checkout)) {
    return true
  }
  const preview = manifest.portalPreview
  if (
    preview &&
    preview.kind !== 'unsupported' &&
    proof?.portalPreview?.status !== 'recipe-verified'
  ) {
    return true
  }
  if (manifest.version === 2) {
    return false
  }
  return (
    (manifest.mode === 'catalogue-read-only' &&
      (proof?.scope !== manifest.mode || proof.catalogueCoverage !== manifest.catalogueCoverage)) ||
    (manifest.invoiceImport?.mode === 'manual' &&
      !isDeepStrictEqual(manifest.invoiceImport, proof?.invoices)) ||
    (manifest.promotions !== undefined &&
      !isDeepStrictEqual(manifest.promotions, proof?.promotions)) ||
    (manifest.dispatchOffer !== undefined && proof?.dispatchOffer !== 'recipe-verified') ||
    manifest.orderEntry !== proof?.orderEntry ||
    (manifest.cartVariants !== undefined &&
      (!isDeepStrictEqual(manifest.cartVariants, proof?.cartVariants) ||
        !isDeepStrictEqual(proof?.cart, ['read', 'add', 'set-quantity', 'remove'])))
  )
}

export function connectorActivationRejection(
  manifest: ConnectorDeliveryManifest,
  identity: { taskId: string; dispatchId: string; commit: string; replacesDispatchId?: string },
  proof?: ConnectorActivationProof
): PegolottiConnectorRejection | null {
  if (
    manifest.version === 4 &&
    (identity.dispatchId !== easyCmdActivationKey(identity.taskId) ||
      identity.commit !== easyCmdActivationVersion(manifest) ||
      (identity.replacesDispatchId && !manifest.orderDraft))
  ) {
    return 'manifest-invalid'
  }
  return missingRequiredConnectorRecipeProof(manifest, proof) ? 'recipe-failed' : null
}

const rejectionReasons: readonly PegolottiConnectorRejection[] = [
  'manifest-missing',
  'manifest-invalid',
  'portal-preview-missing',
  'checkout-missing',
  'recipe-failed',
  'origin-conflict',
  'replacement-stale',
  'repair-contract-changed'
]

function readStoredProof(
  manifest: ConnectorDeliveryManifest,
  raw: unknown
): ConnectorActivationProof | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  try {
    const schema =
      manifest.version === 4
        ? pegolottiEasyCmdPortalProofSchema
        : pegolottiConnectorRecipeProofSchema
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function matchesEasyCmdActivation(
  manifest: Extract<ConnectorDeliveryManifest, { version: 4 }>,
  row: SqliteRow
): boolean {
  return (
    typeof row.taskId === 'string' &&
    row.dispatchId === easyCmdActivationKey(row.taskId) &&
    row.commitHash === easyCmdActivationVersion(manifest) &&
    readStoredProof(manifest, row.recipeProof)?.source === 'portal'
  )
}

export function readConnectorReceipt(row: SqliteRow | undefined): PegolottiConnectorReceipt | null {
  if (!row) {
    return null
  }
  if (
    (row.status === 'activated' || row.status === 'archived') &&
    typeof row.origin === 'string' &&
    typeof row.commitHash === 'string'
  ) {
    const manifest = readStoredConnectorManifest(row.manifest)
    return manifest?.origin === row.origin &&
      (manifest.version !== 4 || matchesEasyCmdActivation(manifest, row))
      ? activatedReceipt(manifest, row.commitHash, readStoredProof(manifest, row.recipeProof))
      : null
  }
  const reason = rejectionReasons.find((entry) => entry === row.reason)
  if (row.status !== 'rejected' || !reason) {
    return null
  }
  let diagnostic
  try {
    const parsed = pegolottiConnectorRecipeDiagnosticSchema.safeParse(
      JSON.parse(String(row.diagnostic))
    )
    diagnostic = parsed.success ? parsed.data : undefined
  } catch {
    /* Older receipts have no native diagnostic. */
  }
  return { status: 'rejected', reason, ...(diagnostic && { diagnostic }) }
}

export function activeConnectorDeliveries(db: Database): ActiveConnectorDelivery[] {
  const recoveries = readConnectorDocumentRecoveries(db)
  return db
    .prepare(`SELECT active.*,
      (SELECT COUNT(*) FROM pegolottiConnectorDeliveries AS archived
       WHERE archived.origin = active.origin AND archived.status = 'archived') AS revision
      FROM pegolottiConnectorDeliveries AS active WHERE active.status = 'activated'
      ORDER BY active.origin`)
    .all()
    .flatMap((row) => {
      const delivery = readActiveConnectorDelivery(row, recoveries(String(row.dispatchId)))
      return delivery ? [delivery] : []
    })
}
