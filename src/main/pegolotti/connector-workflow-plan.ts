import {
  connectorWorkflowPhases,
  type ConnectorWorkflowOwner,
  type ConnectorWorkflowRecord,
  type ConnectorWorkflowPhase,
  type ConnectorWorkflowStep,
  type ConnectorWorkflowSummary
} from '../../shared/pegolotti-connector-workflow'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { connectorProgramTestSchema, type ConnectorProgramTest } from './connector-program-recipe'
import {
  invalidateConnectorWorkflowFixtures,
  lockConnectorWorkflowDescendants
} from './connector-workflow-invalidation'
import {
  connectorWorkflowDraftManifest,
  connectorWorkflowRequiredRoles,
  bindConnectorWorkflowRoleSources,
  refreshConnectorWorkflowRolePhase,
  resetConnectorWorkflowRoleSources,
  retireConnectorWorkflowRoles
} from './connector-workflow-role-plan'
import { refreshEasyCmdWorkflow } from './connector-easycmd-workflow-plan'
import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import {
  invalidateConnectorCartReview,
  connectorCartQualificationSummary,
  connectorQualificationDiscoveryRoles
} from './connector-cart-qualification'
import { connectorWorkflowDigest } from './connector-workflow-digest'
export { connectorWorkflowDigest } from './connector-workflow-digest'

export function newConnectorWorkflow(
  taskId: string,
  origin: string,
  owner: ConnectorWorkflowOwner
): ConnectorWorkflowRecord {
  return {
    schemaVersion: 1,
    taskId,
    origin,
    revision: 0,
    owner,
    updatedAt: Date.now(),
    roles: [],
    steps: connectorWorkflowPhases.map((phase, index) => ({
      phase,
      state: index === 0 ? 'ready' : 'locked',
      blockedBy: index ? [connectorWorkflowPhases[index - 1]!] : []
    }))
  }
}

export function connectorWorkflowStep(
  record: ConnectorWorkflowRecord,
  phase: ConnectorWorkflowPhase,
  role?: ConnectorProgramRole
): ConnectorWorkflowStep {
  const steps = role ? record.roles.find((entry) => entry.role === role)?.steps : record.steps
  const step = steps?.find((entry) => entry.phase === phase)
  if (!step) {
    throw new Error('connector-workflow-step-missing')
  }
  return step
}

export function connectorWorkflowRole(
  record: Pick<ConnectorWorkflowRecord, 'roles'>,
  role: ConnectorProgramRole
) {
  let entry = record.roles.find((value) => value.role === role)
  if (!entry) {
    entry = {
      role,
      implementation: 'native',
      implementationHash: connectorWorkflowDigest({ role }),
      steps: connectorWorkflowPhases.slice(0, 4).map((phase, index) => ({
        phase,
        state: index === 0 ? 'ready' : 'locked',
        blockedBy: index ? [connectorWorkflowPhases[index - 1]!] : []
      }))
    }
    record.roles.push(entry)
  }
  return entry
}

export function refreshConnectorWorkflowPlan(record: ConnectorWorkflowRecord): void {
  if (refreshEasyCmdWorkflow(record)) {
    return
  }
  const manifest = connectorWorkflowDraftManifest(record)
  if (manifest) {
    retireConnectorWorkflowRoles(record, manifest)
    bindConnectorWorkflowRoleSources(record, manifest, connectorWorkflowDigest(manifest))
  }
  for (const phase of connectorWorkflowPhases.slice(0, 4)) {
    if (phase !== 'decouvrir') {
      refreshConnectorWorkflowRolePhase(record, phase, manifest)
    }
    const admitted =
      phase === 'decouvrir'
        ? connectorQualificationDiscoveryRoles(record).every((role) =>
            record.roles.some((entry) => entry.role === role)
          )
        : phase === 'recette-fictive'
          ? Boolean(record.fixture?.recipeProof)
          : phase === 'recette-portail'
            ? Boolean(record.portal)
            : true
    const step = connectorWorkflowStep(record, phase)
    if (phase === 'recette-portail' && step.state === 'running') {
      continue
    }
    if (
      (phase === 'decouvrir' || phase === 'construire') &&
      (step.state === 'needs-fix' || step.state === 'waiting-user')
    ) {
      continue
    }
    const applicable = record.roles.map((role) => connectorWorkflowStep(record, phase, role.role))
    if (
      admitted &&
      applicable.length &&
      applicable.every((entry) => entry.state === 'verified' || entry.state === 'unsupported')
    ) {
      Object.assign(step, {
        state: 'verified',
        blockedBy: [],
        proofKind:
          phase === 'decouvrir'
            ? 'native-observation'
            : phase === 'construire'
              ? 'native-draft'
              : phase === 'recette-fictive'
                ? 'native-fixture'
                : 'native-read'
      })
      delete step.diagnosticCode
    } else if (step.state === 'verified') {
      Object.assign(step, { state: 'ready', blockedBy: [] })
      delete step.proofKind
    }
  }
  lockConnectorWorkflowDescendants(record)
}

export function rebindConnectorWorkflowOwner(
  record: ConnectorWorkflowRecord,
  owner: ConnectorWorkflowOwner
): void {
  if (
    record.owner.dispatchId === owner.dispatchId &&
    record.owner.sessionId === owner.sessionId &&
    record.owner.fence === owner.fence
  ) {
    return
  }
  const portal = connectorWorkflowStep(record, 'recette-portail')
  let interruptedCart =
    portal.state === 'waiting-user' && portal.diagnosticCode === 'cart-restoration-unverified'
  if (portal.state === 'running' && record.cartProbeStarted !== false) {
    try {
      const draft = connectorDeliveryManifestSchema.safeParse(
        JSON.parse(record.draft?.manifest ?? 'null')
      )
      interruptedCart =
        draft.success &&
        Boolean(draft.data.version === 4 ? draft.data.orderDraft : draft.data.routes.cart)
    } catch {
      interruptedCart = record.roles.some((role) => role.role === 'cart')
    }
  }
  record.owner = owner
  invalidateConnectorCartReview(record)
  delete record.cartProbeStarted
  delete record.portal
  for (const step of [...record.steps, ...record.roles.flatMap((entry) => entry.steps)]) {
    if (step.phase === 'recette-fictive' && step.state === 'running') {
      Object.assign(step, { state: 'ready', blockedBy: [] })
    }
    if (
      ['recette-portail', 'activer', 'importer'].includes(step.phase) &&
      step.state !== 'unsupported'
    ) {
      step.state = 'locked'
      step.blockedBy = [
        step.phase === 'recette-portail'
          ? 'recette-fictive'
          : step.phase === 'activer'
            ? 'recette-portail'
            : 'activer'
      ]
      delete step.proofKind
      delete step.diagnosticCode
    }
  }
  if (interruptedCart) {
    Object.assign(portal, {
      state: 'waiting-user',
      blockedBy: [],
      diagnosticCode: 'cart-restoration-unverified'
    })
  }
  refreshConnectorWorkflowPlan(record)
}

export function connectorWorkflowTests(record: ConnectorWorkflowRecord): ConnectorProgramTest[] {
  const parsed = connectorProgramTestSchema.array().safeParse(record.draft?.tests ?? [])
  return parsed.success ? parsed.data : []
}

export function updateConnectorWorkflowDraft(
  record: ConnectorWorkflowRecord,
  manifest: PegolottiConnectorManifest,
  blob: string,
  incoming: readonly ConnectorProgramTest[]
): void {
  const building = connectorWorkflowStep(record, 'construire')
  if (building.diagnosticCode) {
    building.lastDiagnosticCode = building.diagnosticCode
  }
  delete building.diagnosticCode
  building.state = 'ready'
  const tests = new Map(
    connectorWorkflowTests(record).map((test) => [`${test.role}:${test.name}`, test])
  )
  for (const test of incoming) {
    tests.set(`${test.role}:${test.name}`, test)
  }
  const programs = manifest.version === 1 ? manifest.programs : undefined
  const retained = [...tests.values()].filter((test) => programs?.[test.role])
  const diagnostic = record.draft?.diagnostic
  const previousManifest = connectorWorkflowDraftManifest(record)
  const sameManifest =
    previousManifest &&
    connectorWorkflowDigest(previousManifest) === connectorWorkflowDigest(manifest)
  retireConnectorWorkflowRoles(record, manifest)
  resetConnectorWorkflowRoleSources(record, previousManifest, manifest)
  record.draft = {
    manifest: blob,
    tests: retained,
    ...(sameManifest && diagnostic && { diagnostic })
  }
  const { programs: ignored, ...bindings } =
    manifest.version === 1 ? manifest : { ...manifest, programs: undefined }
  void ignored
  const required = connectorWorkflowRequiredRoles(manifest)
  const changed = new Set<ConnectorProgramRole>()
  for (const role of required) {
    const entry = connectorWorkflowRole(record, role)
    const hash = connectorWorkflowDigest({
      bindings,
      role,
      program: programs?.[role] ?? null,
      tests: retained.filter((test) => test.role === role)
    })
    if (entry.implementationHash !== hash) {
      changed.add(role)
      entry.implementationHash = hash
      delete entry.fixtureHash
      for (const step of entry.steps) {
        if (step.phase !== 'decouvrir' && step.state !== 'unsupported') {
          Object.assign(step, {
            state: 'locked',
            blockedBy: [step.phase === 'construire' ? 'decouvrir' : 'construire']
          })
          delete step.proofKind
          delete step.diagnosticCode
        }
      }
    }
    entry.implementation = programs?.[role] ? 'program' : 'native'
  }
  const digest = connectorWorkflowDigest(manifest)
  if (changed.size || record.fixture?.manifestDigest !== digest) {
    invalidateConnectorWorkflowFixtures(record, changed)
  }
  refreshConnectorWorkflowPlan(record)
}

export function readConnectorWorkflowSummary(
  record: ConnectorWorkflowRecord
): ConnectorWorkflowSummary {
  const recovery = record.recovery && {
    attempts: record.recovery.attempts,
    nextAt: record.recovery.nextAt,
    state: record.recovery.state,
    ...(record.recovery.limit !== undefined && { limit: record.recovery.limit }),
    ...(record.recovery.code && { code: record.recovery.code })
  }
  return {
    taskId: record.taskId,
    origin: record.origin,
    revision: record.revision,
    dispatchId: record.owner.dispatchId,
    updatedAt: record.updatedAt,
    hasDraft: Boolean(record.draft),
    steps: record.steps.map((step) => ({ ...step })),
    roles: record.roles.map((role) => ({
      ...role,
      steps: role.steps.map((step) => ({ ...step }))
    })),
    ...connectorCartQualificationSummary(record),
    ...(record.recovery && { recovery })
  }
}
