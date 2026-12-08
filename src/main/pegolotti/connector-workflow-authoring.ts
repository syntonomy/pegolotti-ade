import { z } from 'zod'
import {
  connectorWorkflowRecordSchema,
  type ConnectorWorkflowOwner,
  type ConnectorWorkflowRecord,
  type ConnectorWorkflowPhase,
  type ConnectorWorkflowState,
  type ConnectorWorkflowStep
} from '../../shared/pegolotti-connector-workflow'
import {
  pegolottiConnectorManifestSchema,
  type PegolottiConnectorManifest
} from '../../shared/pegolotti-connector-manifest'
import { loginPath } from '../../shared/pegolotti-connector-routes'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import type { ConnectorProgramTest } from './connector-program-recipe'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import {
  connectorWorkflowRole,
  connectorWorkflowStep,
  newConnectorWorkflow,
  rebindConnectorWorkflowOwner,
  refreshConnectorWorkflowPlan,
  updateConnectorWorkflowDraft
} from './connector-workflow-plan'
import { invalidateConnectorWorkflowFixtures } from './connector-workflow-invalidation'

export type ConnectorWorkflowStore = {
  readWorkflow(
    taskId: string,
    origin: string
  ): ConnectorWorkflowRecord | null | Promise<ConnectorWorkflowRecord | null>
  saveWorkflow(
    record: ConnectorWorkflowRecord,
    expectedRevision: number
  ): ConnectorWorkflowRecord | null | Promise<ConnectorWorkflowRecord | null>
}
export type ConnectorWorkflowContext = {
  store: ConnectorWorkflowStore
  taskId: string
  origin: string
  owner: ConnectorWorkflowOwner
  current: () => boolean
}

function bindObservedCatalogue(
  record: ConnectorWorkflowRecord,
  manifest: PegolottiConnectorManifest
): void {
  if (!record.observedPaths?.length) {
    return
  }
  const found = record.observedPaths.includes(manifest.routes.catalogue)
  const catalogue = connectorWorkflowStep(record, 'decouvrir', 'catalogue')
  Object.assign(catalogue, { state: found ? 'verified' : 'ready', blockedBy: [] })
  if (found) {
    catalogue.proofKind = 'native-observation'
  } else {
    delete catalogue.proofKind
  }
  delete catalogue.diagnosticCode
  const discovery = connectorWorkflowStep(record, 'decouvrir')
  if (discovery.diagnosticCode) {
    discovery.lastDiagnosticCode = discovery.diagnosticCode
  }
  Object.assign(discovery, { state: 'ready', blockedBy: [] })
  delete discovery.diagnosticCode
  delete discovery.proofKind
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
    const record =
      (await context.store.readWorkflow(context.taskId, context.origin)) ??
      newConnectorWorkflow(context.taskId, context.origin, context.owner)
    assertCurrent()
    rebindConnectorWorkflowOwner(record, context.owner)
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
    try {
      value = JSON.parse(input.blob)
    } catch {
      value = null
    }
    const parsed = pegolottiConnectorManifestSchema.safeParse(value)
    if (parsed.success && parsed.data.origin === input.origin) {
      updateConnectorWorkflowDraft(record, parsed.data, input.blob, input.tests ?? [])
      bindObservedCatalogue(record, parsed.data)
    } else {
      record.draft = {
        manifest: input.blob,
        tests: z.array(z.json()).parse(input.tests ?? record.draft?.tests ?? [])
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
  input: ConnectorWorkflowContext & { sourceUrl: string; authenticated: boolean }
): Promise<ConnectorWorkflowRecord> {
  const source = input.sourceUrl.length <= 2048 ? URL.parse(input.sourceUrl, input.origin) : null
  if (
    !input.authenticated ||
    !source ||
    source.origin !== input.origin ||
    source.username ||
    source.password ||
    !loginPath.safeParse(source.pathname).success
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
      ...(record.observedPaths ?? []).filter((path) => path !== source.pathname),
      source.pathname
    ].slice(-128)
    let value: unknown
    try {
      value = JSON.parse(record.draft?.manifest ?? 'null')
    } catch {
      return
    }
    const manifest = pegolottiConnectorManifestSchema.safeParse(value)
    if (manifest.success && manifest.data.origin === record.origin) {
      bindObservedCatalogue(record, manifest.data)
    }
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
    const roles: ConnectorProgramRole[] =
      input.role === 'cart' ? ['cart', 'cartChange'] : [input.role]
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
