// A bot run its agent's usage limit cut short loses no work: it settles as a skip, and the scheduler
// runs it again in its own row once the limit resets, a bounded number of times.
import type { Automation } from '../../shared/automations/automation-definition'
import {
  awaitsUsageLimitRetry,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../shared/automations/history/automation-run-failure-copy'
import { USAGE_LIMIT_CONTINUE_CHAIN_LIMIT } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { LookUsageLimit } from '../bots/bot-background-run-history'
import { USAGE_LIMIT_UNKNOWN_RESET_HOLD_MS } from '../bots/bot-look-around-failures'
import type { AutomationTriggerRunContext } from './automation-trigger-runs'

/** Attempts of one run, its first included; the last one a limit cuts short fails. */
export const USAGE_LIMIT_RUN_ATTEMPTS = USAGE_LIMIT_CONTINUE_CHAIN_LIMIT

/** A reset is reported to the minute; a retry right on it can meet the limit still in place. */
const RESET_MARGIN_MS = 60 * 1000

/** The attempt each retried run was handed. Only this process can see that attempt end, so a
 *  restart loses no attempt it could still count. */
const handedAttempts = new Map<string, number>()

/** Which attempt this dispatch of the run is, when a usage limit ending it runs it again: an event's
 *  run and a wait's deadline run lose their work otherwise. Null for Run now, a recurring schedule's
 *  slot (its next slot comes anyway) and a last attempt. Read once per dispatch. */
export function usageLimitRetryAttempt(
  automation: Pick<Automation, 'once'>,
  run: Pick<AutomationRun, 'id' | 'trigger'>
): number | null {
  const attempt = handedAttempts.get(run.id) ?? 1
  handedAttempts.delete(run.id)
  const lost = run.trigger === 'event' || (run.trigger === 'scheduled' && !!automation.once)
  return lost && attempt < USAGE_LIMIT_RUN_ATTEMPTS ? attempt : null
}

/** How the attempt settles: a skip the scheduler retries at the reset, or after a growing hold. */
export function usageLimitedRunEnd(
  limit: LookUsageLimit,
  attempt: number,
  now: number
): { status: 'skipped_unavailable' } & AutomationRunFailure {
  const resetsAt = limit.resetsAt ?? now + USAGE_LIMIT_UNKNOWN_RESET_HOLD_MS * attempt
  return {
    status: 'skipped_unavailable',
    ...automationRunFailure('usageLimited'),
    errorParams: { attempt, retryAt: Math.max(resetsAt, now) + RESET_MARGIN_MS }
  }
}

/** The attempt a usage-limited run takes next, once its retry time came. */
function dueAttempt(run: AutomationRun, now: number): number | null {
  if (!awaitsUsageLimitRetry(run)) {
    return null
  }
  const { attempt, retryAt } = run.errorParams ?? {}
  return typeof attempt === 'number' && typeof retryAt === 'number' && retryAt <= now
    ? attempt + 1
    : null
}

/** Runs again each usage-limited run whose limit reset, in its own row: only the lane's pending
 *  flip launches it, so a tick that sees it again starts nothing more. */
export async function retryUsageLimitedRuns(
  ctx: AutomationTriggerRunContext,
  now: number,
  isActive: () => boolean
): Promise<void> {
  const due = ctx.store.listAutomationRuns().filter((run) => dueAttempt(run, now) !== null)
  for (const { automationId, id } of due) {
    if (!isActive()) {
      return
    }
    const admitted = await ctx.inLane(automationId, async () => {
      const automation = ctx.store.listAutomations().find((entry) => entry.id === automationId)
      const run = ctx.store.listAutomationRuns(automationId).find((entry) => entry.id === id)
      const attempt = run ? dueAttempt(run, now) : null
      if (!automation?.enabled || attempt === null) {
        return null
      }
      const target = ctx.resolveTarget(automation)
      // A refused retry keeps its row, so a later tick tries again.
      if (await ctx.describeRefusal(target)) {
        return null
      }
      handedAttempts.set(id, attempt)
      // Usage is read again for the attempt that finishes.
      const pending = await ctx.runs.updateRun({
        runId: id,
        status: 'pending',
        error: null,
        usage: null
      })
      return { automation, run: pending, target }
    })
    if (admitted) {
      ctx.launch(admitted.automation, admitted.run, admitted.target)
    }
  }
}
