import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import { pruneAutomationRuns } from '../../../shared/automations/history/automation-run-retention'
import type { AutomationRunOperations } from './automation-run-operations'

export function importAutomationRunHistory(
  operations: AutomationRunOperations,
  history: readonly AutomationRun[]
): void {
  const current = operations.state.automationRuns ?? []
  const byId = new Map(current.map((run) => [run.id, run]))
  for (const run of history) {
    if (!byId.has(run.id) && isFinalAutomationRunStatus(run.status)) {
      byId.set(run.id, run)
    }
  }
  if (byId.size === current.length) {
    return
  }
  const merged = pruneAutomationRuns([...byId.values()])
  if (merged.length === current.length && merged.every((run, index) => run === current[index])) {
    return
  }
  operations.state.automationRuns = merged
  operations.recordAutomationRunsMutation?.(merged)
  operations.flush()
}
