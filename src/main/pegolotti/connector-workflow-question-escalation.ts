import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { ORCHESTRATION_ASK_DEFAULT_TIMEOUT_MS } from '../../shared/orchestration/mailbox/orchestration-ask-timeout'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type {
  DispatchContextRow,
  MessageDeliveryContract
} from '../runtime/orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import type { ConnectorWorkflowRecoveryPorts } from './connector-workflow-recovery-contract'
import {
  connectorRecoveryWaitCode,
  type ConnectorRecoveryEvidence
} from './connector-workflow-recovery-policy'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'

export const CONNECTOR_QUESTION_ESCALATION_GRACE_MS = 15 * 60_000

type PendingConnectorQuestion = {
  id: string
  to: string
  contract: MessageDeliveryContract
  text: string
  askedAt: number
}

function readPendingConnectorQuestion(
  db: OrchestrationDb,
  dispatchId: string
): PendingConnectorQuestion | null {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the SELECT names exactly the row type's columns.
  const row = db.db
    .prepare(
      `SELECT m.id, m.to_handle, m.delivery_contract, m.body, m.created_at
       FROM question_threads q JOIN messages m ON m.id = q.message_id
       WHERE q.dispatch_id = ? AND q.status = 'pending' ORDER BY m.sequence DESC LIMIT 1`
    )
    .get(dispatchId) as
    | {
        id: string
        to_handle: string
        delivery_contract: MessageDeliveryContract
        body: string
        created_at: string
      }
    | undefined
  if (!row) {
    return null
  }
  const askedAt = Date.parse(exposeUtcTimestamp(row.created_at) ?? '')
  return {
    id: row.id,
    to: row.to_handle,
    contract: row.delivery_contract,
    text: redactSecretLike(row.body).replace(/\s+/g, ' ').trim().slice(0, 280),
    askedAt: Number.isFinite(askedAt) ? askedAt : 0
  }
}

export async function followConnectorQuestion(input: {
  ports: ConnectorWorkflowRecoveryPorts
  coordinator: PegolottiMaintenanceCoordinator
  dispatch: DispatchContextRow
  context: ConnectorWorkflowContext
  record: ConnectorWorkflowRecord
  evidence: ConnectorRecoveryEvidence & { waitReason?: 'coordinator' }
  now: number
}): Promise<'busy' | 'waiting-user' | null> {
  const { ports, coordinator, dispatch, context, record, now } = input
  if (connectorRecoveryWaitCode(record, input.evidence) !== 'coordinator-answer-pending') {
    return null
  }
  const assertCurrent = () => void context.current()
  if (await ports.resumeCoordinator?.(coordinator, dispatch.id, assertCurrent)) {
    return 'busy'
  }
  const db = ports.runtime.getOrchestrationDb()
  const question = readPendingConnectorQuestion(db, dispatch.id)
  if (!question) {
    return null
  }
  const save = async (code: string, waitingSince: number, remindedAt?: number) => {
    await mutateConnectorWorkflow(context, (value) => {
      value.recovery = {
        attempts: value.recovery?.attempts ?? 0,
        limit: 8,
        signature: input.evidence.key,
        signatures: value.recovery?.signatures ?? [],
        nextAt: now,
        state: 'waiting-user',
        code,
        waitingSince,
        ...(remindedAt !== undefined && { remindedAt }),
        question: { id: question.id, text: question.text, askedAt: question.askedAt }
      }
    })
    ports.noticeBlocked?.(context.origin, code, waitingSince)
    ports.publish()
  }
  const prior = record.recovery
  if (
    prior?.state !== 'waiting-user' ||
    prior.question?.id !== question.id ||
    prior.waitingSince === undefined
  ) {
    await save('coordinator-answer-pending', now)
    return 'waiting-user'
  }
  if (prior.code === 'agent-question-unanswered') {
    ports.noticeBlocked?.(context.origin, prior.code, prior.waitingSince)
    return 'waiting-user'
  }
  if (prior.remindedAt === undefined) {
    if (now - prior.waitingSince < ORCHESTRATION_ASK_DEFAULT_TIMEOUT_MS) {
      return 'waiting-user'
    }
    await save('coordinator-answer-pending', prior.waitingSince, now)
    assertCurrent()
    db.insertMessage({
      from: 'pegolotti:connector-recovery',
      to: question.to,
      subject: 'Question en attente',
      body: `Question en attente pour ${context.origin} (${question.id}) : ${question.text}\nRéponds à cette question de l’ouvrier pour qu’il reprenne la création du connecteur.`,
      type: 'escalation',
      priority: 'high',
      runId: coordinator.runId,
      deliveryContract: question.contract
    })
    return 'waiting-user'
  }
  if (now - prior.remindedAt >= CONNECTOR_QUESTION_ESCALATION_GRACE_MS) {
    await save('agent-question-unanswered', prior.waitingSince, prior.remindedAt)
  }
  return 'waiting-user'
}
