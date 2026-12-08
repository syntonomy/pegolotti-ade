import type { CodexStructuredDynamicToolOrigin } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from '../pegolotti/connector-workflow-authoring'
import { readConnectorWorkflowSummary } from '../pegolotti/connector-workflow-plan'
import type { ConnectorWorkflowPhase } from '../../shared/pegolotti-connector-workflow'

type Scope = NonNullable<Awaited<ReturnType<typeof pegolottiCodexConnectorWorkerOrigin>>>
export const connectorSkillSteps = [
  'decouvrir',
  'construire',
  'recette-fictive',
  'recette-portail',
  'activer'
] as const
export const connectorSkillMissions = ['quantites'] as const

export function connectorWorkerWorkflowContext(
  scope: Scope,
  origin: CodexStructuredDynamicToolOrigin
): ConnectorWorkflowContext {
  return {
    store: pegolottiConnectorStoreForProfile(scope.profileId),
    taskId: scope.request.taskId,
    origin: scope.request.origin,
    owner: { dispatchId: scope.dispatchId, sessionId: scope.workerSessionId, fence: origin.fence },
    current: scope.isCurrent
  }
}

export async function readConnectorWorkerGuide(
  scope: Scope,
  origin: CodexStructuredDynamicToolOrigin,
  phase?: ConnectorWorkflowPhase,
  draft = false,
  selectedMission?: (typeof connectorSkillMissions)[number]
) {
  const context = connectorWorkerWorkflowContext(scope, origin)
  let record = await context.store.readWorkflow(context.taskId, context.origin)
  if (!context.current()) {
    throw new Error('connector-workflow-changed')
  }
  const ownerChanged =
    record &&
    (record.owner.dispatchId !== context.owner.dispatchId ||
      record.owner.sessionId !== context.owner.sessionId ||
      record.owner.fence !== context.owner.fence)
  const startsPreparation =
    phase &&
    ['decouvrir', 'construire'].includes(phase) &&
    record?.steps.some((step) => step.phase === phase && step.state === 'ready')
  if (!record || ownerChanged || startsPreparation) {
    record = await mutateConnectorWorkflow(context, (value) => {
      const step = value.steps.find((entry) => entry.phase === phase)
      if (startsPreparation && step?.state === 'ready') {
        step.state = 'running'
      }
    })
  }
  const { BUNDLED_SKILL_GUIDES } = await import('../../shared/skills/bundled/bundled-skill-guides')
  if (!context.current()) {
    throw new Error('connector-workflow-changed')
  }
  const nextPhase = record.steps.find((step) =>
    ['needs-fix', 'running', 'ready', 'waiting-user'].includes(step.state)
  )?.phase
  const selectedPhase = phase ?? nextPhase
  const guide =
    selectedPhase &&
    BUNDLED_SKILL_GUIDES.find(
      (entry) =>
        entry.name ===
        `pegolotti-connecteur-${selectedPhase === 'importer' ? 'activer' : selectedPhase}`
    )
  const mission = BUNDLED_SKILL_GUIDES.find(
    (entry) =>
      entry.name ===
      (selectedMission ? `pegolotti-connecteur-${selectedMission}` : 'pegolotti-connecteur')
  )
  return {
    workflow: readConnectorWorkflowSummary(record),
    ...((selectedMission || phase === undefined) &&
      mission && {
        mission: { name: mission.name, instructions: mission.markdown }
      }),
    etapes: connectorSkillSteps.map((etape) => ({ etape, skill: `pegolotti-connecteur-${etape}` })),
    missions: connectorSkillMissions.map((name) => ({
      mission: name,
      skill: `pegolotti-connecteur-${name}`
    })),
    ...(guide && { skill: { name: guide.name, instructions: guide.markdown } }),
    ...((draft || phase === undefined) && record.draft && { brouillon: record.draft }),
    prochaineEtape: nextPhase,
    instructionsDeReprise:
      'Reprends la première étape non vérifiée avec son skill et le brouillon conservé. Corrige seulement le diagnostic indiqué. Les étapes verrouillées attendent leurs prérequis ; aucune validation ne peut être déclarée par le texte de la conversation.'
  }
}
