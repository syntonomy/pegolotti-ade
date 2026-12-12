import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import { connectorWorkflowDigest } from './connector-workflow-plan'

export type ConnectorRecoveryFailure = { code: string; phase: string }
export type ConnectorRecoveryEvidence = {
  key: string
  state: 'idle' | 'settled' | 'working' | 'waiting-user' | 'unknown'
}

export function connectorRecoveryFailure(
  record: ConnectorWorkflowRecord
): ConnectorRecoveryFailure {
  if (
    record.roles.some((role) => role.role === 'cart') &&
    record.steps.some((step) => step.phase === 'recette-portail' && step.state === 'running') &&
    record.cartProbeStarted !== false
  ) {
    return { code: 'cart-restoration-unverified', phase: 'recette-portail' }
  }
  const failed = [...record.steps, ...record.roles.flatMap((role) => role.steps)].find(
    (step) => step.state === 'needs-fix' && step.diagnosticCode
  )
  const next =
    failed ?? record.steps.find((step) => !['verified', 'unsupported'].includes(step.state))
  return { code: failed?.diagnosticCode ?? 'workflow-incomplete', phase: next?.phase ?? 'activer' }
}

export function connectorRecoveryNeedsUser(code: string): boolean {
  return /(?:restor|rollback|session-changed|account-changed|paused|cancel)|(?:^|[-_])(?:auth|authentication|authenticated|unauthenticated|login|consent|permission)(?:[-_]|$)/.test(
    code
  )
}

/** Engine limits that another agent turn cannot lift; retrying only burns its attempts. */
function connectorRecoveryHitsEngineLimit(code: string): boolean {
  return code === 'live-read-budget-exceeded'
}

export function connectorRecoveryBlockedCode(record: ConnectorWorkflowRecord): string {
  const { code } = connectorRecoveryFailure(record)
  return connectorRecoveryHitsEngineLimit(code) ? code : 'recovery-engine-check-required'
}

export function connectorRecoveryWaitCode(
  record: ConnectorWorkflowRecord,
  evidence: ConnectorRecoveryEvidence & { waitReason?: 'coordinator' }
): string {
  const failure = connectorRecoveryFailure(record)
  const human = [...record.steps, ...record.roles.flatMap((role) => role.steps)].find(
    (step) => step.state === 'waiting-user'
  )
  if (human || connectorRecoveryNeedsUser(failure.code)) {
    return human?.diagnosticCode ?? failure.code
  }
  return evidence.waitReason === 'coordinator'
    ? 'coordinator-answer-pending'
    : evidence.state === 'unknown'
      ? 'worker-authority-unverified'
      : failure.code
}

export function connectorRecoveryDecision(
  record: ConnectorWorkflowRecord,
  evidence: ConnectorRecoveryEvidence,
  now: number,
  manual = false
): 'resume' | 'wait' | 'waiting-user' | 'blocked' {
  if (evidence.state === 'working') {
    return 'wait'
  }
  const failure = connectorRecoveryFailure(record)
  if (
    evidence.state === 'unknown' ||
    evidence.state === 'waiting-user' ||
    record.steps.some((step) => step.state === 'waiting-user') ||
    connectorRecoveryNeedsUser(failure.code)
  ) {
    return 'waiting-user'
  }
  if (connectorRecoveryHitsEngineLimit(failure.code)) {
    return manual ? 'resume' : 'blocked'
  }
  const prior = record.recovery
  const signature = connectorRecoverySignature(record)
  if (
    (prior?.attempts ?? 0) >= 8 ||
    (prior?.signatures?.find((entry) => entry.signature === signature)?.attempts ?? 0) >= 3
  ) {
    return manual ? 'resume' : 'blocked'
  }
  if (
    prior &&
    (prior.nextAt > now || (prior.state === 'running' && prior.signature === evidence.key))
  ) {
    return 'wait'
  }
  return 'resume'
}

export function connectorRecoverySignature(record: ConnectorWorkflowRecord): string {
  return connectorWorkflowDigest({
    ...connectorRecoveryFailure(record),
    draft: record.draft ? connectorWorkflowDigest(record.draft) : null
  })
}

export function reserveConnectorRecovery(
  record: ConnectorWorkflowRecord,
  evidence: ConnectorRecoveryEvidence,
  now: number,
  manual = false
): void {
  const reset = manual && connectorRecoveryDecision(record, evidence, now) === 'blocked'
  if (connectorRecoveryDecision(record, evidence, now, manual) !== 'resume') {
    throw new Error('connector-workflow-recovery-not-admitted')
  }
  const signature = connectorRecoverySignature(record)
  const recovery = reset ? undefined : record.recovery
  const signatures = [...(recovery?.signatures ?? [])].map((entry) => ({ ...entry }))
  const prior = signatures.find((entry) => entry.signature === signature)
  if (prior) {
    prior.attempts++
  } else {
    signatures.push({ signature, attempts: 1 })
  }
  const attempts = (recovery?.attempts ?? 0) + 1
  record.recovery = {
    attempts,
    limit: 8,
    signature: evidence.key,
    signatures,
    nextAt: now + Math.min(60_000, 3_000 * 2 ** (attempts - 1)),
    state: 'running',
    code: connectorRecoveryFailure(record).code
  }
}

export function connectorRecoveryInstructions(
  record: ConnectorWorkflowRecord,
  receipt?: PegolottiConnectorReceipt | null
): string {
  const { phase, code } = connectorRecoveryFailure(record)
  return [
    'Reprise automatique du workflow de création existant, sans nouveau fournisseur ni nouvelle sélection publique.',
    `Destination déjà fixée : ${record.origin}. Étape à reprendre : ${phase}. Diagnostic natif : ${code}.`,
    ...(receipt?.status === 'rejected' && receipt.diagnostic
      ? [`Diagnostic natif de l’activation rejetée : ${JSON.stringify(receipt.diagnostic)}`]
      : []),
    ...(record.draft?.diagnostic
      ? [
          `Dernier diagnostic natif de panier conservé pour ce brouillon : ${JSON.stringify(record.draft.diagnostic)}. Ce diagnostic ne prouve pas une nouvelle lecture ni un test réussi.`
        ]
      : []),
    'Utilise le skill de création de connecteurs et consulte consulter_contrat_connecteur avec {"brouillon":true}.',
    record.draft
      ? 'Le manifeste et ses tests sont conservés dans le brouillon natif. Reprends ces artefacts ; corrige seulement le diagnostic et ses prérequis manquants.'
      : 'Aucun brouillon natif complet n’a été retrouvé. Consulte les observations de cette même demande, sans inventer des preuves.',
    'Les preuves existantes restent celles du registre : un script proposé ne prouve ni une lecture réelle ni un test réussi.',
    'Si le portail est ready, closed ou failed, appelle observer_portail_fournisseur({connexion:true}) pour contrôler la session existante. renouveler:true ne connecte pas le portail. Poursuis seulement après connected ; attends l’utilisateur si ADE renvoie awaiting-login, une autorisation manquante ou une restauration incertaine.',
    'Observe librement en lecture seule ; les écritures sont réservées à tester_manifeste_connecteur(panierReel:true), avec sonde bornée et restauration. Aucune commande finale ni paiement.',
    'Exécute recette-fictive puis recette-portail selon leurs prérequis, livre le même connecteur seulement après validation native. Ne marque aucune étape toi-même.',
    'Si le même diagnostic persiste après correction, conserve le brouillon et indique le code natif précis ; ne masque pas une limite du moteur par un catalogue partiel.'
  ].join('\n')
}
