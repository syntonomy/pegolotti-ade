import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type {
  ConnectorWorkflowRecord,
  ConnectorWorkflowPhase
} from '../../shared/pegolotti-connector-workflow'
import type { ConnectorAuthoringInput } from './connector-authoring-validation'
import {
  mutateConnectorWorkflow,
  saveConnectorWorkflowDraft,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { connectorWorkflowDigest, connectorWorkflowStep } from './connector-workflow-plan'

function parsedManifest(blob: string) {
  try {
    return pegolottiConnectorManifestSchema.safeParse(JSON.parse(blob))
  } catch {
    return undefined
  }
}
const uncertainRestoration = (record: ConnectorWorkflowRecord) =>
  record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')

export async function beginConnectorWorkflowValidation(
  context: ConnectorWorkflowContext,
  input: ConnectorAuthoringInput
) {
  await saveConnectorWorkflowDraft({ ...context, blob: input.blob, tests: input.tests })
  const phase: ConnectorWorkflowPhase =
    (input.liveCart && !input.phase) || input.mode === 'delivery' || input.phase === 'portail'
      ? 'recette-portail'
      : 'recette-fictive'
  let verified: ConnectorWorkflowRecord | undefined
  const record = await mutateConnectorWorkflow(context, (record) => {
    verified = undefined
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
    verified =
      input.mode === 'delivery' && step.state === 'verified' ? structuredClone(record) : undefined
    Object.assign(step, { state: 'running', blockedBy: [] })
    if (phase === 'recette-portail') {
      record.cartProbeStarted = false
    }
    delete step.diagnosticCode
  })
  return { record, verified }
}
