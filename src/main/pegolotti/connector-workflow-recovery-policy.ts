import {
  CONNECTOR_RECOVERY_BUDGET_REFRESH_MS,
  type ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import { PEGOLOTTI_APP_CORRECTION_CODE } from '../../shared/pegolotti-agent-app-integrity'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import { readConnectorLinkedOrigins } from './connector-commercial-selection'

export type ConnectorRecoveryFailure = { code: string; phase: string }
export type ConnectorRecoveryEvidence = {
  key: string
  state: 'idle' | 'settled' | 'working' | 'waiting-user' | 'unknown'
  /** The blocking code the worker's own report or its coordinator's answer gave. */
  workerBlock?: string
  /** The running app's commit, when the build carries one. */
  build?: string
  /** ADE's own portal session is verified for this task. */
  portalSignedIn?: boolean
}

/** The worker stopped on the owner's sign-in: only that sign-in, never another attempt, resumes it. */
function connectorRecoveryAwaitsSignIn(
  evidence: Pick<ConnectorRecoveryEvidence, 'workerBlock' | 'portalSignedIn'>
): boolean {
  return evidence.workerBlock === 'portal-user-action-required' && !evidence.portalSignedIn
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
function connectorRecoveryEngineLimit(
  record: ConnectorWorkflowRecord,
  evidence: Pick<ConnectorRecoveryEvidence, 'workerBlock'>
): string | undefined {
  return [evidence.workerBlock, connectorRecoveryFailure(record).code].find(
    (code) => code === PEGOLOTTI_APP_CORRECTION_CODE || code === 'live-read-budget-exceeded'
  )
}

/** An app correction whose attempt ran on another commit gets one new attempt per installed build,
 *  also once that attempt stopped for the owner, or paused before any build judged its outcome. */
export function connectorRecoveryNewBuild(
  record: ConnectorWorkflowRecord,
  evidence: Pick<ConnectorRecoveryEvidence, 'workerBlock' | 'build'>
): boolean {
  const prior = record.recovery
  const unjudged =
    prior?.state === 'blocked' ||
    (prior?.state === 'waiting-user' && prior.code === 'worker-authority-unverified')
  return Boolean(
    evidence.build &&
    prior &&
    (prior.build ? prior.build !== evidence.build : unjudged) &&
    connectorRecoveryEngineLimit(record, evidence) === PEGOLOTTI_APP_CORRECTION_CODE
  )
}

const TRANSIENT_RETRY_WINDOW_MS = 12 * 60 * 60_000
const TRANSIENT_FIRST_DELAY_MS = 5 * 60_000
const TRANSIENT_MAX_DELAY_MS = 60 * 60_000

function connectorRecoveryTransientCode(record: ConnectorWorkflowRecord): boolean {
  const { code } = connectorRecoveryFailure(record)
  return code === 'temporary-unavailable' || code === 'connector-validation-interrupted'
}

/** Supplier outages clear on their own: they are retried for hours without spending the budget. */
function connectorRecoveryTransient(record: ConnectorWorkflowRecord, now: number): boolean {
  const since = record.recovery?.transient?.since
  return (
    connectorRecoveryTransientCode(record) &&
    (since === undefined || now - since < TRANSIENT_RETRY_WINDOW_MS)
  )
}

function connectorRecoveryBudgetSpent(record: ConnectorWorkflowRecord): boolean {
  const prior = record.recovery
  const signature = connectorRecoverySignature(record)
  return (
    (prior?.attempts ?? 0) >= 8 ||
    (prior?.signatures?.find((entry) => entry.signature === signature)?.attempts ?? 0) >= 3
  )
}

function connectorRecoveryBudgetRefreshed(record: ConnectorWorkflowRecord, now: number): boolean {
  return (
    record.recovery?.state === 'blocked' &&
    record.recovery.code === 'recovery-engine-check-required' &&
    now - record.recovery.nextAt >= CONNECTOR_RECOVERY_BUDGET_REFRESH_MS
  )
}

export function connectorRecoveryBlockedCode(
  record: ConnectorWorkflowRecord,
  evidence: Pick<ConnectorRecoveryEvidence, 'workerBlock'>
): string {
  return connectorRecoveryEngineLimit(record, evidence) ?? 'recovery-engine-check-required'
}

export function connectorRecoveryWaitCode(
  record: ConnectorWorkflowRecord,
  evidence: ConnectorRecoveryEvidence & { waitReason?: 'coordinator' }
): string {
  if (connectorRecoveryAwaitsSignIn(evidence)) {
    return 'portal-user-action-required'
  }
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
): 'resume' | 'retry-later' | 'wait' | 'waiting-user' | 'blocked' {
  if (evidence.state === 'working') {
    return 'wait'
  }
  const failure = connectorRecoveryFailure(record)
  if (
    evidence.state === 'unknown' ||
    evidence.state === 'waiting-user' ||
    connectorRecoveryAwaitsSignIn(evidence) ||
    record.steps.some((step) => step.state === 'waiting-user') ||
    connectorRecoveryNeedsUser(failure.code)
  ) {
    return 'waiting-user'
  }
  if (connectorRecoveryEngineLimit(record, evidence)) {
    return manual || connectorRecoveryNewBuild(record, evidence) ? 'resume' : 'blocked'
  }
  const prior = record.recovery
  const transient = connectorRecoveryTransient(record, now)
  if (transient && !prior?.transient && !manual) {
    return 'retry-later'
  }
  if (
    !transient &&
    connectorRecoveryBudgetSpent(record) &&
    !connectorRecoveryBudgetRefreshed(record, now)
  ) {
    return manual ? 'resume' : 'blocked'
  }
  if (
    !(manual && transient) &&
    prior &&
    (prior.nextAt > now || (prior.state === 'running' && prior.signature === evidence.key))
  ) {
    return 'wait'
  }
  return 'resume'
}

/** Holds a recovery until `nextAt` without spending an attempt. */
export function holdConnectorRecovery(
  record: ConnectorWorkflowRecord,
  evidence: ConnectorRecoveryEvidence,
  code: string,
  nextAt: number,
  transient = record.recovery?.transient
): void {
  record.recovery = {
    attempts: record.recovery?.attempts ?? 0,
    limit: 8,
    signature: evidence.key,
    signatures: record.recovery?.signatures ?? [],
    nextAt,
    state: 'scheduled',
    code,
    ...(transient && { transient })
  }
}

export function scheduleConnectorTransientRecovery(
  record: ConnectorWorkflowRecord,
  evidence: ConnectorRecoveryEvidence,
  now: number
): void {
  holdConnectorRecovery(
    record,
    evidence,
    connectorRecoveryFailure(record).code,
    now + TRANSIENT_FIRST_DELAY_MS,
    { since: now, attempts: 0 }
  )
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
  const newBuild = connectorRecoveryNewBuild(record, evidence)
  const reset =
    (manual && connectorRecoveryDecision(record, evidence, now) === 'blocked') ||
    newBuild ||
    (connectorRecoveryBudgetSpent(record) && connectorRecoveryBudgetRefreshed(record, now))
  if (connectorRecoveryDecision(record, evidence, now, manual) !== 'resume') {
    throw new Error('connector-workflow-recovery-not-admitted')
  }
  const recovery = reset ? undefined : record.recovery
  if (connectorRecoveryTransient(record, now)) {
    const attempts = (recovery?.transient?.attempts ?? 0) + 1
    record.recovery = {
      attempts: recovery?.attempts ?? 0,
      limit: 8,
      signature: evidence.key,
      signatures: recovery?.signatures ?? [],
      nextAt: now + Math.min(TRANSIENT_MAX_DELAY_MS, TRANSIENT_FIRST_DELAY_MS * 2 ** attempts),
      state: 'running',
      code: connectorRecoveryFailure(record).code,
      transient: { since: recovery?.transient?.since ?? now, attempts }
    }
    return
  }
  const signature = connectorRecoverySignature(record)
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
    code: connectorRecoveryFailure(record).code,
    // A supplier outage outlasting its window keeps its streak so it is not retried apart again.
    ...(recovery?.transient &&
      connectorRecoveryTransientCode(record) && { transient: recovery.transient }),
    // The attempt's own build, kept even if the owner is asked something before it ends.
    ...(evidence.build && { build: evidence.build })
  }
}

export function connectorRecoveryInstructions(
  record: ConnectorWorkflowRecord,
  receipt?: PegolottiConnectorReceipt | null,
  taskSpec = ''
): string {
  const { phase, code } = connectorRecoveryFailure(record)
  const linked = readConnectorLinkedOrigins(taskSpec).map(({ url }) => url)
  return [
    'Reprise automatique du workflow de création existant, sans nouveau fournisseur ni nouvelle sélection publique.',
    `Destination déjà fixée : ${record.origin}. Étape à reprendre : ${phase}. Diagnostic natif : ${code}.`,
    ...(linked.length
      ? [
          `Boutiques liées déjà rattachées à cette même session : ${linked.join(', ')}. ADE les rattache de nouveau après la connexion vérifiée ; lis-les avec leur adresse absolue.`
        ]
      : []),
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
