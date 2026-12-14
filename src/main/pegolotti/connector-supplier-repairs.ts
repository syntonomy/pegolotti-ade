import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import { connectorRepairPrefix, type ConnectorRepair } from './connector-repair-task'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import { connectorMarkerPrefix } from './connector-request-selection'
import { readPegolottiConnectorTaskRequest } from './connector-task-request'
import type { PegolottiIncidentTaskReference } from './incident-orchestration'

export type ConnectorSupplierRepair = { task: TaskRow; repair: ConnectorRepair }

/** Every repair and diagnosis of one supplier, across all coordination runs. */
export function connectorSupplierRepairs(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  supplierId: PegolottiLiveSupplierId
): ConnectorSupplierRepair[] {
  return runtime
    .getOrchestrationDb()
    .listTasks()
    .flatMap((task) => {
      const [marker, , header] = task.spec.split('\n', 3)
      if (
        !marker?.startsWith(connectorMarkerPrefix) ||
        !header?.startsWith(connectorRepairPrefix)
      ) {
        return []
      }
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
 * Another run's repair counts only while an agent works on it: nothing starts its waiting tasks.
 * With an operation, only a repair whose instructions cover that operation is joined;
 * a scoped catch-up and an incident repair never join each other.
 */
export function openConnectorSupplierRepair(
  repairs: readonly ConnectorSupplierRepair[],
  runId: string,
  replacesDispatchId: string,
  operation?: ConnectorRepair['operation'],
  scope?: ConnectorRepair['scope']
): PegolottiIncidentTaskReference | null {
  const open = repairs.find(
    ({ task, repair }) =>
      repair.replacesDispatchId === replacesDispatchId &&
      (!operation || repair.operation === operation) &&
      repair.scope === scope &&
      isOpenConnectorRepair(task) &&
      (task.run_id === runId || task.status === 'dispatched')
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
