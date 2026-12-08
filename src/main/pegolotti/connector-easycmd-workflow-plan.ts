import { pegolottiEasyCmdSupplierManifestSchema } from '../../shared/pegolotti-connector-easycmd-manifest'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import { lockConnectorWorkflowDescendants } from './connector-workflow-invalidation'

export const easyCmdWorkflowRoles = ['account', 'catalogue', 'cart', 'cartChange'] as const

export function refreshEasyCmdWorkflow(record: ConnectorWorkflowRecord): boolean {
  let manifest: unknown
  try {
    manifest = JSON.parse(record.draft?.manifest ?? 'null')
  } catch {
    return false
  }
  const parsed = pegolottiEasyCmdSupplierManifestSchema.safeParse(manifest)
  if (!parsed.success || !parsed.data.orderDraft) {
    return false
  }
  const nativeRoles = record.roles.filter((role) =>
    easyCmdWorkflowRoles.some((name) => name === role.role)
  )
  for (const step of [...record.steps, ...nativeRoles.flatMap((role) => role.steps)]) {
    if (step.phase === 'construire' || step.phase === 'recette-fictive') {
      Object.assign(step, { state: 'unsupported', blockedBy: [] })
      delete step.proofKind
      delete step.diagnosticCode
    }
  }
  const discovery = record.steps.find((step) => step.phase === 'decouvrir')
  if (
    discovery &&
    easyCmdWorkflowRoles.every((role) =>
      nativeRoles.some(
        (entry) =>
          entry.role === role &&
          entry.steps.some((step) => step.phase === 'decouvrir' && step.state === 'verified')
      )
    )
  ) {
    Object.assign(discovery, { state: 'verified', blockedBy: [], proofKind: 'native-observation' })
    delete discovery.diagnosticCode
  }
  lockConnectorWorkflowDescendants(record)
  return true
}
