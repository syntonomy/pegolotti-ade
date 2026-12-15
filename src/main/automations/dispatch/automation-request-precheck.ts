import { failedPrecheckResult, runAutomationPrecheck } from './precheck-runner'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationPrecheckResult } from '../../../shared/automations/history/automation-run'
import type { Store } from '../../persistence/loading-store/store'
import type { AutomationRunTargetResult } from '../ownership/run-target-resolution'

export async function runAutomationRequestPrecheck(
  store: Store,
  automationId: string,
  runId: string,
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
): Promise<AutomationPrecheckResult | null> {
  const automation = store.listAutomations().find((entry) => entry.id === automationId)
  if (!automation) {
    throw new Error('Automation not found.')
  }
  const run = store.listAutomationRuns(automationId).find((entry) => entry.id === runId)
  if (!run) {
    throw new Error('Automation run not found.')
  }
  if (automation.action || run.trigger !== 'scheduled' || !automation.precheck) {
    return null
  }
  const target = resolveTarget(automation)
  if (!target.ok) {
    return failedPrecheckResult(automation.precheck, Date.now(), target.error)
  }
  if ('action' in target) {
    return null
  }
  return await runAutomationPrecheck({
    precheck: automation.precheck,
    target:
      automation.executionTargetType === 'ssh'
        ? { type: 'ssh', cwd: target.cwd, connectionId: automation.executionTargetId }
        : { type: 'local', cwd: target.cwd }
  })
}
