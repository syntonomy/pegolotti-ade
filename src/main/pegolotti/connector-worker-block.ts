import {
  PEGOLOTTI_APP_CORRECTION_CODE,
  PEGOLOTTI_APP_CORRECTION_SIGNAL
} from '../../shared/pegolotti-agent-app-integrity'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

const BLOCKED_CODE = /^[a-z][a-z0-9._-]{0,95}$/

/** The blocking code a connector worker ended its Dispatch on: its worker_done blockedCode, or an
 *  app correction the coordinator answered or the report names. */
export function readConnectorWorkerBlock(
  db: OrchestrationDb,
  dispatchId: string
): string | undefined {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the SELECT names exactly the row type's columns.
  const report = db.db
    .prepare(
      `SELECT body, json_extract(payload, '$.blockedCode') AS blocked_code FROM messages
        WHERE type = 'worker_done' AND json_valid(payload)
          AND json_extract(payload, '$.dispatchId') = ?
          AND json_extract(payload, '$.outcome') = 'failed'
        ORDER BY sequence DESC LIMIT 1`
    )
    .get(dispatchId) as { body: string; blocked_code: unknown } | undefined
  if (typeof report?.blocked_code === 'string' && BLOCKED_CODE.test(report.blocked_code)) {
    return report.blocked_code
  }
  if (report?.body.includes(PEGOLOTTI_APP_CORRECTION_SIGNAL)) {
    return PEGOLOTTI_APP_CORRECTION_CODE
  }
  const answer = db.db
    .prepare(
      `SELECT 1 FROM question_threads
        WHERE dispatch_id = ? AND instr(answer_body, ?) > 0 LIMIT 1`
    )
    .get(dispatchId, PEGOLOTTI_APP_CORRECTION_SIGNAL)
  return answer === undefined ? undefined : PEGOLOTTI_APP_CORRECTION_CODE
}
