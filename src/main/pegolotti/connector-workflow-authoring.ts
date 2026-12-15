import { z } from 'zod'
import {
  connectorWorkflowRecordSchema,
  type ConnectorWorkflowOwner,
  type ConnectorWorkflowRecord,
  type ConnectorWorkflowPhase,
  type ConnectorWorkflowState,
  type ConnectorWorkflowStep
} from '../../shared/pegolotti-connector-workflow'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { loginPath, observedPath } from '../../shared/pegolotti-connector-routes'
import { connectorPathKey } from './connector-portal-origin-scope'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import type { ConnectorProgramTest } from './connector-program-recipe'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import {
  connectorWorkflowRole,
  connectorWorkflowStep,
  newConnectorWorkflow,
  refreshConnectorWorkflowPlan,
  updateConnectorWorkflowDraft
} from './connector-workflow-plan'
import { invalidateConnectorWorkflowFixtures } from './connector-workflow-invalidation'
import { inheritConnectorWorkflow } from './connector-workflow-inheritance'
import { rebindConnectorWorkflowOwner } from './connector-workflow-owner-rebind'
import type { PegolottiLogReporter } from './pegolotti-logs'
import {
  connectorIdentityIssue,
  connectorManifestIssues,
  invalidConnectorManifestJson
} from './connector-candidate-manifest'

export type ConnectorWorkflowStore = {
  readWorkflow(
    taskId: string,
    origin: string
  ): ConnectorWorkflowRecord | null | Promise<ConnectorWorkflowRecord | null>
  readLatestWorkflow?(
    origin: string,
    excludedTaskId: string
  ): ConnectorWorkflowRecord | null | Promise<ConnectorWorkflowRecord | null>
  readOriginWorkflows?(
    origin: string
  ): ConnectorWorkflowRecord[] | Promise<ConnectorWorkflowRecord[]>
  hasOpenCartRecovery?(origin: string): boolean | Promise<boolean>
  readOpenCartRecoveryWorkflows?(): ConnectorWorkflowRecord[] | Promise<ConnectorWorkflowRecord[]>
  saveWorkflow(
    record: ConnectorWorkflowRecord,
    expectedRevision: number
  ): ConnectorWorkflowRecord | null | Promise<ConnectorWorkflowRecord | null>
}
/** The authoring dossier a validation writes to; `report` journals real cart probe writes. */
export type ConnectorWorkflowBinding = {
  store: ConnectorWorkflowStore
  owner: ConnectorWorkflowOwner
  report?: PegolottiLogReporter
}
export type ConnectorWorkflowContext = {
  store: ConnectorWorkflowStore
  taskId: string
  origin: string
  owner: ConnectorWorkflowOwner
  current: () => boolean
  requireCartQualification?: true
}

export async function mutateConnectorWorkflow(
  context: ConnectorWorkflowContext,
  update: (record: ConnectorWorkflowRecord) => void
): Promise<ConnectorWorkflowRecord> {
  const assertCurrent = () => {
    if (!context.current()) {
      throw new Error('connector-workflow-changed')
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    assertCurrent()
    let record = await context.store.readWorkflow(context.taskId, context.origin)
    if (!record) {
      const previous = await context.store.readLatestWorkflow?.(context.origin, context.taskId)
      assertCurrent()
      record = previous
        ? inheritConnectorWorkflow(previous, context.taskId, context.owner)
        : newConnectorWorkflow(context.taskId, context.origin, context.owner)
    }
    assertCurrent()
    rebindConnectorWorkflowOwner(record, context.owner)
    if (context.requireCartQualification) {
      record.cartQualificationRequired = true
      connectorWorkflowRole(record, 'cart')
    }
    update(record)
    refreshConnectorWorkflowPlan(record)
    record.updatedAt = Date.now()
    connectorWorkflowRecordSchema.parse(record)
    const saved = await withPegolottiDatabaseAuthority(assertCurrent, () =>
      context.store.saveWorkflow(record, record.revision)
    )
    assertCurrent()
    if (saved) {
      return saved
    }
  }
  throw new Error('connector-workflow-revision-conflict')
}

export async function saveConnectorWorkflowDraft(
  input: ConnectorWorkflowContext & {
    blob: string
    tests?: readonly ConnectorProgramTest[]
  }
): Promise<ConnectorWorkflowRecord> {
  if (Buffer.byteLength(input.blob) > 512 * 1024) {
    throw new Error('connector-workflow-draft-too-large')
  }
  return mutateConnectorWorkflow(input, (record) => {
    if (
      record.steps.some(
        (step) =>
          (step.phase === 'recette-fictive' || step.phase === 'recette-portail') &&
          step.state === 'running'
      )
    ) {
      throw new Error('connector-workflow-stage-busy')
    }
    let value: unknown
    let json = true
    try {
      value = JSON.parse(input.blob)
    } catch {
      json = false
    }
    const parsed = pegolottiConnectorManifestSchema.safeParse(value)
    if (parsed.success && parsed.data.origin === input.origin) {
      updateConnectorWorkflowDraft(record, parsed.data, input.blob, input.tests ?? [])
    } else {
      const issues = !json
        ? [invalidConnectorManifestJson]
        : parsed.success
          ? [connectorIdentityIssue('origin')]
          : connectorManifestIssues(parsed.error.issues)
      record.draft = {
        manifest: input.blob,
        tests: z.array(z.json()).parse(input.tests ?? record.draft?.tests ?? []),
        manifestIssues: issues.map(({ path, message }) => ({ path, message }))
      }
      delete record.fixture
      delete record.portal
      invalidateConnectorWorkflowFixtures(record, new Set(record.roles.map((role) => role.role)))
      for (const role of record.roles) {
        const building = connectorWorkflowStep(record, 'construire', role.role)
        if (building.state !== 'unsupported') {
          Object.assign(building, {
            state: 'needs-fix',
            blockedBy: [],
            diagnosticCode: 'manifest-invalid'
          })
          delete building.proofKind
        }
      }
      Object.assign(connectorWorkflowStep(record, 'construire'), {
        state: 'needs-fix',
        blockedBy: [],
        diagnosticCode: 'manifest-invalid'
      })
    }
  })
}

export async function recordConnectorWorkflowSource(
  input: ConnectorWorkflowContext & {
    sourceUrl: string
    authenticated: boolean
    // Same-site shops attached by this task's verified session; their pages keep their origin.
    linkedOrigins?: readonly string[]
  }
): Promise<ConnectorWorkflowRecord> {
  const source = input.sourceUrl.length <= 2048 ? URL.parse(input.sourceUrl, input.origin) : null
  const key = source && connectorPathKey(input.origin, source)
  if (
    !input.authenticated ||
    !source ||
    !key ||
    (source.origin !== input.origin && !input.linkedOrigins?.includes(source.origin)) ||
    source.username ||
    source.password ||
    !loginPath.safeParse(source.pathname).success ||
    !observedPath.safeParse(key).success
  ) {
    throw new Error('connector-workflow-source-unverified')
  }
  return mutateConnectorWorkflow(input, (record) => {
    connectorWorkflowRole(record, 'account')
    const account = connectorWorkflowStep(record, 'decouvrir', 'account')
    Object.assign(account, {
      state: 'verified',
      blockedBy: [],
      proofKind: 'native-observation'
    })
    delete account.diagnosticCode
    const discovery = connectorWorkflowStep(record, 'decouvrir')
    if (discovery.diagnosticCode) {
      discovery.lastDiagnosticCode = discovery.diagnosticCode
    }
    Object.assign(discovery, { state: 'ready', blockedBy: [] })
    delete discovery.diagnosticCode
    delete discovery.proofKind
    record.observedPaths = [
      ...(record.observedPaths ?? []).filter((path) => path !== key),
      key
    ].slice(-128)
  })
}

export async function recordConnectorWorkflowObservation(
  input: ConnectorWorkflowContext & {
    role: ConnectorProgramRole
    state: 'verified' | 'unsupported'
    evidenceDigest?: string
  }
): Promise<ConnectorWorkflowRecord> {
  return mutateConnectorWorkflow(input, (record) => {
    if (input.role === 'cart' && input.state === 'verified') {
      delete record.cartQualification
    }
    const roles: ConnectorProgramRole[] =
      input.role === 'cart' ? ['cart', 'cartChange', 'orderConditions'] : [input.role]
    const discovery = connectorWorkflowStep(record, 'decouvrir')
    if (discovery.diagnosticCode) {
      discovery.lastDiagnosticCode = discovery.diagnosticCode
    }
    delete discovery.diagnosticCode
    discovery.state = 'ready'
    for (const role of roles) {
      const entry = connectorWorkflowRole(record, role)
      for (const step of entry.steps) {
        if (step.phase === 'decouvrir' || input.state === 'unsupported') {
          Object.assign(step, {
            state: input.state,
            blockedBy: [],
            proofKind: 'native-observation'
          })
          delete step.diagnosticCode
        }
      }
      if (input.evidenceDigest) {
        entry.evidenceDigest = input.evidenceDigest
      }
    }
  })
}

export async function recordConnectorWorkflowPhase(
  input: ConnectorWorkflowContext & {
    phase: ConnectorWorkflowPhase
    state: ConnectorWorkflowState
    proofKind?: ConnectorWorkflowStep['proofKind']
    diagnosticCode?: string
  }
): Promise<ConnectorWorkflowRecord> {
  return mutateConnectorWorkflow(input, (record) => {
    const step = connectorWorkflowStep(record, input.phase)
    Object.assign(step, {
      state: input.state,
      blockedBy: [],
      ...(input.proofKind && { proofKind: input.proofKind }),
      ...(input.diagnosticCode && { diagnosticCode: input.diagnosticCode })
    })
  })
}
