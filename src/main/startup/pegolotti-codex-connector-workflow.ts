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
export const connectorSkillMissions = ['commerce', 'promotions', 'quantites', 'panier'] as const

export function connectorWorkerWorkflowContext(
  scope: Scope,
  origin: CodexStructuredDynamicToolOrigin
): ConnectorWorkflowContext {
  return {
    store: pegolottiConnectorStoreForProfile(scope.profileId),
    taskId: scope.request.taskId,
    origin: scope.request.origin,
    owner: { dispatchId: scope.dispatchId, sessionId: scope.workerSessionId, fence: origin.fence },
    current: scope.isCurrent,
    ...(scope.request.status === 'dispatched' && !scope.request.repair
      ? { requireCartQualification: true as const }
      : {})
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
  const completed = scope.request.status === 'completed'
  if (
    completed &&
    (!record ||
      record.owner.dispatchId !== scope.dispatchId ||
      record.owner.sessionId !== scope.workerSessionId)
  ) {
    throw new Error('connector-workflow-unavailable')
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
  if (
    !completed &&
    (!record ||
      ownerChanged ||
      startsPreparation ||
      (context.requireCartQualification && !record.cartQualificationRequired))
  ) {
    record = await mutateConnectorWorkflow(context, (value) => {
      const step = value.steps.find((entry) => entry.phase === phase)
      if (startsPreparation && step?.state === 'ready') {
        step.state = 'running'
      }
    })
  }
  if (!record) {
    throw new Error('connector-workflow-unavailable')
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
    ...(completed && { lectureSeule: true }),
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
    instructionsDeReprise: completed
      ? 'La livraison de cette demande est clôturée. Consulte observer_portail_fournisseur({suivi:true}) pour les résultats natifs d’activation et d’import ; cette lecture ne relance ni préparation ni recette.'
      : 'Reprends la première étape non vérifiée avec son skill et le brouillon conservé. Corrige seulement le diagnostic indiqué. Les étapes verrouillées attendent leurs prérequis ; aucune validation ne peut être déclarée par le texte de la conversation.'
  }
}
