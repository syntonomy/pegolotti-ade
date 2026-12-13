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
    discovery.state !== 'waiting-user' &&
    discovery.state !== 'needs-fix' &&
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
  const portal = record.steps.find((step) => step.phase === 'recette-portail')
  if (!portal) {
    return true
  }
  for (const role of nativeRoles) {
    const step = role.steps.find((entry) => entry.phase === 'recette-portail')
    if (
      !step ||
      step.state === 'waiting-user' ||
      step.diagnosticCode === 'cart-restoration-unverified'
    ) {
      continue
    }
    const discovered =
      discovery?.state === 'verified' &&
      role.steps.some((entry) => entry.phase === 'decouvrir' && entry.state === 'verified')
    if (!discovered) {
      Object.assign(step, { state: 'locked', blockedBy: ['decouvrir'] })
      delete step.proofKind
      continue
    }
    if (step.state === 'verified' && portal.state !== 'waiting-user') {
      continue
    }
    Object.assign(step, {
      state: portal.state === 'verified' ? 'ready' : portal.state,
      blockedBy: [...portal.blockedBy]
    })
    delete step.proofKind
    if (portal.diagnosticCode) {
      step.diagnosticCode = portal.diagnosticCode
    } else {
      delete step.diagnosticCode
    }
  }
  const conditions = record.roles.find((role) => role.role === 'orderConditions')
  const conditionPortal = conditions?.steps.find((step) => step.phase === 'recette-portail')
  if (conditionPortal && ['locked', 'ready'].includes(conditionPortal.state)) {
    const discovered = conditions?.steps.some(
      (step) => step.phase === 'decouvrir' && step.state === 'verified'
    )
    const ready = discovered && portal.state === 'verified'
    Object.assign(conditionPortal, {
      state: ready ? 'ready' : 'locked',
      blockedBy: ready ? [] : [discovered ? 'recette-portail' : 'decouvrir']
    })
  }
  return true
}
