import {
  PEGOLOTTI_APP_CORRECTION_CODE,
  PEGOLOTTI_APP_CORRECTION_SIGNAL
} from '../../shared/pegolotti-agent-app-integrity'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

const BLOCKED_CODE = /^[a-z][a-z0-9._-]{0,95}$/
/** Subject of the workflow resume Pegolotti sends a connector worker; it opens a new attempt. */
export const CONNECTOR_WORKFLOW_RESUME_SUBJECT = 'Poursuivre la création du connecteur'

function normalizedSignalText(text: string): string {
  return text
    .normalize('NFC')
    .toLocaleLowerCase('fr')
    .replace(/[‘’ʼ'`]/g, '’')
}

/** Whether the text opens with the signal, as the coordinator's rule asks; quoting it later is not a verdict. */
function opensWithAppCorrectionSignal(text: string): boolean {
  return normalizedSignalText(text)
    .replace(/^[\s«"“*>:-]+/u, '')
    .startsWith(normalizedSignalText(PEGOLOTTI_APP_CORRECTION_SIGNAL))
}

/** The blocking code a connector worker ended its current attempt on: its worker_done blockedCode, or
 *  an app correction the coordinator answered or the report opens with. An attempt starts at the
 *  latest workflow resume sent to the Dispatch, so a retried attempt does not inherit an old verdict. */
export function readConnectorWorkerBlock(
  db: OrchestrationDb,
  dispatchId: string
): string | undefined {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the SELECT names exactly the row type's columns.
  const resume = db.db
    .prepare(
      `SELECT COALESCE(MAX(sequence), 0) AS since FROM messages
        WHERE to_handle = ? AND type = 'status' AND subject = ?`
    )
    .get(`dispatch:${dispatchId}`, CONNECTOR_WORKFLOW_RESUME_SUBJECT) as { since: number }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the SELECT names exactly the row type's columns.
  const report = db.db
    .prepare(
      `SELECT body, json_extract(payload, '$.blockedCode') AS blocked_code FROM messages
        WHERE type = 'worker_done' AND json_valid(payload)
          AND json_extract(payload, '$.dispatchId') = ?
          AND json_extract(payload, '$.outcome') = 'failed'
          AND sequence > ?
        ORDER BY sequence DESC LIMIT 1`
    )
    .get(dispatchId, resume.since) as { body: string; blocked_code: unknown } | undefined
  if (typeof report?.blocked_code === 'string' && BLOCKED_CODE.test(report.blocked_code)) {
    return report.blocked_code
  }
  if (report && opensWithAppCorrectionSignal(report.body)) {
    return PEGOLOTTI_APP_CORRECTION_CODE
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the SELECT names exactly the row type's columns.
  const answers = db.db
    .prepare(
      `SELECT q.answer_body AS body FROM question_threads q
         LEFT JOIN messages asked ON asked.id = q.message_id AND asked.run_id = q.run_id
         LEFT JOIN messages answered ON answered.id = q.answer_message_id AND answered.run_id = q.run_id
        WHERE q.dispatch_id = ? AND q.answer_body IS NOT NULL
          AND COALESCE(answered.sequence, asked.sequence, 0) > ?`
    )
    .all(dispatchId, resume.since) as { body: string }[]
  return answers.some((answer) => opensWithAppCorrectionSignal(answer.body))
    ? PEGOLOTTI_APP_CORRECTION_CODE
    : undefined
}
