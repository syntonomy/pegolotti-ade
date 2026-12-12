import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type { ConnectorRepair } from './connector-repair-task'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import { readPegolottiConnectorTaskRequest } from './connector-task-request'
import type { PegolottiIncidentTaskReference } from './incident-orchestration'

export type ConnectorSupplierRepair = { task: TaskRow; repair: ConnectorRepair }

/** Every repair and diagnosis the coordinator run holds for one supplier. */
export function connectorSupplierRepairs(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  runId: string,
  supplierId: PegolottiLiveSupplierId
): ConnectorSupplierRepair[] {
  return runtime
    .getOrchestrationDb()
    .listTasks({ runId })
    .flatMap((task) => {
      const repair = readPegolottiConnectorTaskRequest(runtime, task.id)?.repair
      return repair?.supplierId === supplierId ? [{ task, repair }] : []
    })
}

export function isOpenConnectorRepair(task: TaskRow): boolean {
  return (
    ['pending', 'ready', 'dispatched'].includes(task.status) &&
    !isPegolottiConnectorRequestCancelled(task)
  )
}

/**
 * A new incident joins the repair already working on this delivery instead of opening a rival one.
 * With an operation, only a repair whose instructions cover that operation is joined.
 */
export function openConnectorSupplierRepair(
  repairs: readonly ConnectorSupplierRepair[],
  replacesDispatchId: string,
  operation?: ConnectorRepair['operation']
): PegolottiIncidentTaskReference | null {
  const open = repairs.find(
    ({ task, repair }) =>
      repair.replacesDispatchId === replacesDispatchId &&
      (!operation || repair.operation === operation) &&
      isOpenConnectorRepair(task)
  )
  return open ? { runId: open.task.run_id, taskId: open.task.id, status: open.task.status } : null
}

/** A finished diagnosis already covers the incident until it occurs again. */
export function connectorDiagnosisConcluded(
  repairs: readonly {
    task: Pick<TaskRow, 'status' | 'completed_at' | 'spec' | 'result'>
    repair: Pick<ConnectorRepair, 'diagnosis' | 'incidentId' | 'operation'>
  }[],
  log: Pick<PegolottiLog, 'id' | 'operation' | 'lastAt'>
): boolean {
  const lastAt = Date.parse(log.lastAt)
  return repairs.some(
    ({ task, repair }) =>
      repair.diagnosis &&
      repair.incidentId === log.id &&
      repair.operation === log.operation &&
      task.status === 'completed' &&
      !isPegolottiConnectorRequestCancelled(task) &&
      Date.parse(exposeUtcTimestamp(task.completed_at) ?? '') >= lastAt
  )
}
