import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorTask } from './connector-task-request'

/** Whether an unfinished Pegolotti connector request owns this worker's lineage. Pegolotti retries such a
 *  request on its own Task, with its contract and portal tools; a generic follow-up has neither. */
export function pegolottiConnectorRequestRetriesItself(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  dispatchId: string
): boolean {
  const db = runtime.getOrchestrationDb()
  const seen = new Set<string>()
  for (
    let dispatch = db.getDispatchContextById(dispatchId);
    dispatch && !seen.has(dispatch.id);
    dispatch = dispatch.follow_up_of_dispatch_id
      ? db.getDispatchContextById(dispatch.follow_up_of_dispatch_id)
      : undefined
  ) {
    seen.add(dispatch.id)
    const request = readPegolottiConnectorTask(runtime, dispatch.task_id)
    if (request) {
      return request.status !== 'completed'
    }
  }
  return false
}
