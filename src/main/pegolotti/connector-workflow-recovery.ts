import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { withoutPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiMaintenanceCoordinator } from './maintenance-coordinator'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import type { ConnectorWorkflowRecoveryPorts } from './connector-workflow-recovery-contract'
import { observeConnectorRecoveryWorker } from './connector-workflow-recovery-worker'
import { createConnectorProbeLineRemoval } from './connector-cart-probe-line-removal'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { closeSilentPegolottiTasks } from './silent-task-closing'
import { retireSupersededConnectorRecoveries } from './connector-workflow-superseded-recovery'

const SILENT_TASK_SWEEP_MS = 60 * 60_000

export function latestConnectorWorkflowRequests(
  runtime: ConnectorWorkflowRecoveryPorts['runtime'],
  coordinators: readonly PegolottiMaintenanceCoordinator[]
) {
  const tasks = coordinators
    .flatMap((coordinator) =>
      runtime
        .getOrchestrationDb()
        .listTasks({ runId: coordinator.runId })
        .slice(-500)
        .flatMap((task) => {
          const request = readPegolottiConnectorTaskRequest(runtime, task.id)
          return request && !request.repair?.diagnosis && request.runId === coordinator.runId
            ? [{ coordinator, task, request }]
            : []
        })
    )
    .sort((a, b) => a.task.created_at.localeCompare(b.task.created_at))
    .toReversed()
  const latest = new Map<string, (typeof tasks)[number]>()
  for (const entry of tasks) {
    if (!latest.has(entry.request.origin)) {
      latest.set(entry.request.origin, entry)
    }
  }
  return latest
}

export function followConnectorWorkflowRecovery(
  ports: ConnectorWorkflowRecoveryPorts & {
    coordinators: () =>
      | readonly PegolottiMaintenanceCoordinator[]
      | Promise<readonly PegolottiMaintenanceCoordinator[]>
    report?: PegolottiLogReporter
    /** The connector no longer waits on its owner, so its open stop notice can close. */
    noticeCleared?: (origin: string) => void | Promise<void>
  }
) {
  const db = ports.runtime.getOrchestrationDb()
  let stopped = false
  let running = false
  let scheduled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let quietRuns = 0
  // The first sweep waits an hour, so restart recovery can mark the workers it resumes first.
  let silentSweptAt = Date.now()
  const current = () => !stopped && ports.current()
  const removeProbeLines = createConnectorProbeLineRemoval({ ...ports, current })

  async function drain() {
    if (!current()) {
      return
    }
    await removeProbeLines().catch(() => {})
    const coordinators = await ports.coordinators()
    if (!current()) {
      return
    }
    const sweeping = Date.now() - silentSweptAt >= SILENT_TASK_SWEEP_MS
    if (sweeping) {
      silentSweptAt = Date.now()
      const closed = await closeSilentPegolottiTasks({
        runtime: ports.runtime,
        runIds: coordinators.map(({ runId }) => runId),
        report: ports.report,
        current,
        quotaHold: ports.quotaHold
      }).catch(() => 0)
      if (closed > 0) {
        ports.publish()
      }
    }
    const host = getStructuredAgentSessionHost()
    const owned = coordinators.filter((coordinator) => {
      const owner = host?.deps.store.getRecord(coordinator.sessionId)
      const run = db.getRun(coordinator.runId)
      return (
        coordinator.connectorMode === 'native' &&
        owner?.provider === 'codex' &&
        isNativeLocalLocation(owner.location) &&
        owner.location.workspaceKind === 'folder' &&
        owner.location.workspaceId === coordinator.workspaceId &&
        run &&
        currentRunCoordinatorOrcaSessionId(run) === coordinator.sessionId
      )
    })
    for (const { coordinator, task, request } of latestConnectorWorkflowRequests(
      ports.runtime,
      owned
    ).values()) {
      if (!current()) {
        return
      }
      const before = await ports.store.readWorkflow(task.id, request.origin)
      const taskCurrent = () =>
        current() &&
        latestConnectorWorkflowRequests(ports.runtime, owned).get(request.origin)?.task.id ===
          task.id
      await recoverConnectorWorkflowTask({
        ...ports,
        current: taskCurrent,
        coordinator,
        taskId: task.id,
        origin: request.origin,
        observe: (dispatch, assertCurrent) =>
          observeConnectorRecoveryWorker({
            runtime: ports.runtime,
            coordinator,
            dispatch,
            origin: request.origin,
            assertCurrent
          })
      }).catch(() => {
        if (current()) {
          console.warn(
            '[pegolotti] La reprise du workflow attend une nouvelle vérification native.'
          )
        }
      })
      const retired = !sweeping
        ? 0
        : await retireSupersededConnectorRecoveries({
            readTask: (taskId) => db.getTask(taskId),
            store: ports.store,
            origin: request.origin,
            assertCurrent: () => {
              if (!current()) {
                throw new Error('connector-workflow-changed')
              }
            }
          }).catch(() => 0)
      if (retired > 0) {
        ports.publish()
      }
      const after = await ports.store.readWorkflow(task.id, request.origin)
      if (current() && !['blocked', 'waiting-user'].includes(after?.recovery?.state ?? '')) {
        // An unreadable profile state keeps the stop open rather than ending the sweep.
        try {
          await ports.noticeCleared?.(request.origin)
        } catch {}
      }
      if ((after?.recovery?.attempts ?? 0) > (before?.recovery?.attempts ?? 0)) {
        return
      }
    }
  }

  function wake() {
    if (!current() || scheduled) {
      return
    }
    scheduled = true
    if (running) {
      return
    }
    clearTimeout(timer)
    queueMicrotask(() => {
      scheduled = false
      running = true
      void withoutPegolottiDatabaseAuthority(drain)
        .catch(() => {
          if (current()) {
            console.warn('[pegolotti] La reprise des connecteurs attend un nouveau contrôle.')
          }
        })
        .finally(() => {
          running = false
          if (scheduled) {
            scheduled = false
            wake()
          } else if (current()) {
            timer = setTimeout(wake, Math.min(60_000, 3_000 * 2 ** Math.min(quietRuns++, 5)))
            timer.unref()
          }
        })
    })
  }
  const unsubscribe = db.crewChanges.subscribe((facets) => {
    if (facets.has('topology')) {
      quietRuns = 0
      wake()
    }
  })
  wake()
  return {
    refresh() {
      quietRuns = 0
      wake()
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      unsubscribe()
    }
  }
}
