import { z } from 'zod'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorProgramRoles } from '../../shared/pegolotti-connector-program'
import { pegolottiConnectorRecipeProofSchema } from '../../shared/pegolotti-connector-recipe-proof'
import {
  connectorWorkflowPhases,
  type ConnectorWorkflowRecord,
  type ConnectorWorkflowPhase
} from '../../shared/pegolotti-connector-workflow'
import {
  runConnectorAuthoringValidation,
  type ConnectorAuthoringInput
} from './connector-authoring-validation'
import {
  mutateConnectorWorkflow,
  saveConnectorWorkflowDraft,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import {
  connectorWorkflowDigest,
  connectorWorkflowStep,
  readConnectorWorkflowSummary
} from './connector-workflow-plan'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import * as cartWorkflow from './connector-workflow-cart-diagnostic'
import { connectorCartQualificationFailure } from './connector-cart-qualification-validation'

const reportSchema = z.object({
  status: z.string().optional(),
  code: z.string().optional(),
  role: z.enum(connectorProgramRoles).optional(),
  testedRoles: z.array(z.enum(connectorProgramRoles)).optional(),
  programTests: z.object({ roles: z.array(z.enum(connectorProgramRoles)) }).optional(),
  diagnostic: z.object({ code: z.string().optional() }).optional(),
  failurePhase: z.enum(connectorWorkflowPhases).optional(),
  liveCart: z.object({ restored: z.boolean() }).optional(),
  cart: z.object({ restored: z.boolean() }).optional(),
  restorationDiagnostic: z.record(z.string(), z.unknown()).optional()
})
const safeCode = (value: string | undefined) =>
  value && /^[a-z][a-z0-9._-]{0,95}$/.test(value) ? value : undefined
const uncertainRestoration = (record: ConnectorWorkflowRecord) =>
  record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')

function parsedManifest(blob: string) {
  try {
    return pegolottiConnectorManifestSchema.safeParse(JSON.parse(blob))
  } catch {
    return undefined
  }
}

async function beginValidation(
  context: ConnectorWorkflowContext,
  input: ConnectorAuthoringInput
): Promise<ConnectorWorkflowRecord> {
  await saveConnectorWorkflowDraft({ ...context, blob: input.blob, tests: input.tests })
  const phase: ConnectorWorkflowPhase =
    (input.liveCart && !input.phase) || input.mode === 'delivery' || input.phase === 'portail'
      ? 'recette-portail'
      : 'recette-fictive'
  return mutateConnectorWorkflow(context, (record) => {
    if (uncertainRestoration(record)) {
      return
    }
    const step = connectorWorkflowStep(record, phase)
    const parsed = parsedManifest(input.blob)
    if (!parsed?.success) {
      return
    }
    const sameDraft = parsedManifest(record.draft?.manifest ?? '')
    if (
      !sameDraft?.success ||
      connectorWorkflowDigest(sameDraft.data) !== connectorWorkflowDigest(parsed.data)
    ) {
      throw new Error('connector-workflow-source-changed')
    }
    if (step.state === 'running') {
      throw new Error('connector-workflow-stage-busy')
    }
    const discoveryReady = connectorWorkflowStep(record, 'decouvrir').state === 'verified'
    const fixtureReady =
      record.fixture?.manifestDigest === connectorWorkflowDigest(parsed.data) &&
      record.fixture.recipeProof
    if (!discoveryReady || (phase === 'recette-portail' && !fixtureReady)) {
      return
    }
    Object.assign(step, { state: 'running', blockedBy: [] })
    if (phase === 'recette-portail') {
      record.cartProbeStarted = false
    }
    delete step.diagnosticCode
  })
}

async function finishValidation(
  context: ConnectorWorkflowContext,
  input: ConnectorAuthoringInput,
  result: { success: boolean; report: unknown; recipeProof?: unknown; accountFingerprint?: string }
): Promise<ConnectorWorkflowRecord> {
  const report = reportSchema.parse(result.report)
  const parsed = parsedManifest(input.blob)
  return mutateConnectorWorkflow(context, (record) => {
    const draft = parsedManifest(record.draft?.manifest ?? '')
    if (
      parsed?.success &&
      (!draft?.success ||
        connectorWorkflowDigest(draft.data) !== connectorWorkflowDigest(parsed.data))
    ) {
      throw new Error('connector-workflow-source-changed')
    }
    cartWorkflow.recordConnectorWorkflowCartDiagnostic(record, result)
    const tested = new Set(report.testedRoles ?? report.programTests?.roles ?? [])
    for (const role of record.roles) {
      if (tested.has(role.role) || (result.success && role.implementation === 'native')) {
        if (connectorWorkflowStep(record, 'recette-fictive', role.role).state === 'unsupported') {
          continue
        }
        role.fixtureHash = role.implementationHash
        Object.assign(connectorWorkflowStep(record, 'recette-fictive', role.role), {
          state: 'verified',
          blockedBy: [],
          proofKind: 'native-fixture'
        })
      }
    }
    if (result.success && parsed?.success) {
      const recipe = pegolottiConnectorRecipeProofSchema.safeParse(result.recipeProof)
      if (recipe.success) {
        record.fixture = {
          manifestDigest: connectorWorkflowDigest(parsed.data),
          recipeProof: recipe.data,
          roleHashes: record.roles
            .filter((role) => role.fixtureHash === role.implementationHash)
            .map((role) => ({ role: role.role, hash: role.implementationHash }))
        }
      }
      Object.assign(connectorWorkflowStep(record, 'recette-fictive'), {
        state: 'verified',
        blockedBy: [],
        proofKind: 'native-fixture'
      })
      if (report.status === 'validated' && result.accountFingerprint) {
        record.portal = {
          manifestDigest: connectorWorkflowDigest(parsed.data),
          owner: context.owner,
          accountFingerprint: result.accountFingerprint,
          verifiedAt: Date.now(),
          ...(report.liveCart && { cartRestored: report.liveCart.restored })
        }
        for (const role of record.roles) {
          const live = connectorWorkflowStep(record, 'recette-portail', role.role)
          if (live.state !== 'unsupported') {
            Object.assign(live, { state: 'verified', blockedBy: [], proofKind: 'native-read' })
          }
        }
        Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
          state: 'verified',
          blockedBy: [],
          proofKind: report.liveCart?.restored ? 'native-cart' : 'native-read'
        })
      }
    } else {
      const phase: ConnectorWorkflowPhase =
        report.failurePhase ??
        (report.code === 'manifest-invalid' || report.code === 'manifest-missing'
          ? 'construire'
          : report.code === 'program-test-failed' ||
              report.code === 'recipe-failed' ||
              input.phase === 'fictive'
            ? 'recette-fictive'
            : 'recette-portail')
      if (phase === 'recette-portail') {
        delete record.portal
        for (const role of record.roles) {
          const live = connectorWorkflowStep(record, 'recette-portail', role.role)
          if (live.state !== 'unsupported') {
            Object.assign(live, { state: 'locked', blockedBy: ['recette-fictive'] })
            delete live.proofKind
          }
        }
      } else {
        delete record.fixture
        delete record.portal
      }
      const uncertainCart =
        report.code === 'live-cart-test-failed' &&
        (report.cart?.restored === false ||
          (report.restorationDiagnostic !== undefined && report.cart?.restored !== true))
      const code = uncertainCart
        ? 'cart-restoration-unverified'
        : (safeCode(report.diagnostic?.code) ?? safeCode(report.code))
      if (phase === 'construire') {
        for (const role of record.roles) {
          const building = connectorWorkflowStep(record, 'construire', role.role)
          if (building.state !== 'unsupported') {
            Object.assign(building, {
              state: 'needs-fix',
              blockedBy: [],
              ...(code && { diagnosticCode: code })
            })
            delete building.proofKind
          }
        }
      }
      const waiting =
        report.status === 'waiting' ||
        ['program-tests-required', 'live-cart-test-required'].includes(code ?? '')
      const step = connectorWorkflowStep(record, phase, report.role)
      Object.assign(step, {
        state: uncertainCart
          ? 'waiting-user'
          : waiting
            ? 'locked'
            : code?.includes('login')
              ? 'waiting-user'
              : 'needs-fix',
        blockedBy: waiting ? [phase === 'recette-fictive' ? 'construire' : 'recette-fictive'] : [],
        ...(code && { diagnosticCode: code })
      })
      delete step.proofKind
      if (report.role) {
        const role = record.roles.find((entry) => entry.role === report.role)
        if (role) {
          delete role.fixtureHash
        }
        Object.assign(connectorWorkflowStep(record, phase), { ...step })
      }
    }
  })
}

export async function validateConnectorAuthoring(
  input: Omit<ConnectorAuthoringInput, 'preparedWorkflow'>
) {
  if (!input.workflow || !input.current()) {
    return runConnectorAuthoringValidation(input)
  }
  const context: ConnectorWorkflowContext = {
    ...input.workflow,
    taskId: input.request.taskId,
    origin: input.request.origin,
    current: input.current,
    ...(!input.request.repair ? { requireCartQualification: true as const } : {})
  }
  let record: ConnectorWorkflowRecord
  try {
    record = await beginValidation(context, input)
  } catch {
    return {
      success: false as const,
      report: { status: 'waiting', code: 'connector-workflow-unavailable' }
    }
  }
  const qualification = connectorCartQualificationFailure(record, input.blob, context.owner)
  if (qualification) {
    return qualification
  }
  if (connectorWorkflowStep(record, 'decouvrir').state !== 'verified') {
    return {
      success: false as const,
      report: {
        status: 'waiting',
        code: 'workflow-prerequisite-required',
        blockedBy: ['decouvrir'],
        workflow: readConnectorWorkflowSummary(record)
      }
    }
  }
  let result: Awaited<ReturnType<typeof runConnectorAuthoringValidation>>
  try {
    result = await runConnectorAuthoringValidation({ ...input, preparedWorkflow: record }, () =>
      cartWorkflow.recordConnectorWorkflowCartProbeStart(context, input.blob)
    )
  } catch (error) {
    const failure = {
      success: false as const,
      report: {
        code: 'connector-validation-interrupted',
        failurePhase: 'construire' as const,
        diagnostic: connectorRecipeDiagnostic(
          error,
          input.phase === 'fictive' ? 'protocol' : 'portal'
        )
      }
    }
    result = failure
  }
  try {
    record = await finishValidation(context, input, result)
  } catch {
    return {
      success: false as const,
      report: { status: 'waiting', code: 'connector-workflow-source-changed' }
    }
  }
  return { ...result, report: { ...result.report, workflow: readConnectorWorkflowSummary(record) } }
}
