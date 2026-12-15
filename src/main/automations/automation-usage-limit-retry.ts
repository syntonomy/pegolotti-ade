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
import type { AutomationRunWriter } from './run-history/run-writer'

/** Attempts of one run, its first included; the last one a limit cuts short fails. */
export const USAGE_LIMIT_RUN_ATTEMPTS = USAGE_LIMIT_CONTINUE_CHAIN_LIMIT

/** A reset is reported to the minute; a retry right on it can meet the limit still in place. */
const RESET_MARGIN_MS = 60 * 1000

/** A retry refused at its claim waits about a tick, as one its tick refused waits for the next. */
const REFUSED_RETRY_DELAY_MS = 60 * 1000

/** Which attempt this dispatch of the run is, when a usage limit ending it runs it again: an event's
 *  run and a wait's deadline run lose their work otherwise. Null for Run now, a recurring schedule's
 *  slot (its next slot comes anyway) and a last attempt. */
export function usageLimitRetryAttempt(
  automation: Pick<Automation, 'once'>,
  run: Pick<AutomationRun, 'trigger' | 'usageLimitAttempt'>
): number | null {
  const attempt = run.usageLimitAttempt ?? 1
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
      // Usage is read again for the attempt that finishes.
      const pending = await ctx.runs.updateRun({
        runId: id,
        status: 'pending',
        error: null,
        usage: null,
        usageLimitAttempt: attempt
      })
      return { automation, run: pending, target }
    })
    if (admitted) {
      ctx.launch(admitted.automation, admitted.run, admitted.target)
    }
  }
}

/** The same attempt waiting again, due at `retryAt`: a lost or refused retry consumes no attempt. */
function waitingAgain(usageLimitAttempt: number, retryAt: number) {
  return {
    ...automationRunFailure('usageLimited'),
    errorParams: { attempt: usageLimitAttempt - 1, retryAt }
  }
}

/** What a refusal at the claim records: a retry waits on as the same attempt, any other run skips. */
export function claimRefusal(
  run: Pick<AutomationRun, 'usageLimitAttempt'>,
  failure: AutomationRunFailure,
  now = Date.now()
): AutomationRunFailure {
  return run.usageLimitAttempt === undefined
    ? failure
    : waitingAgain(run.usageLimitAttempt, now + REFUSED_RETRY_DELAY_MS)
}

/** A retry a restart caught before its launch claimed it, which startup would fail as never launched. */
function lostUsageLimitRetry(run: Pick<AutomationRun, 'status' | 'usageLimitAttempt'>) {
  return run.status === 'pending' && run.usageLimitAttempt !== undefined
}

/** Puts each lost retry back to waiting, due at once, so the next tick runs that same attempt;
 *  returns the other runs. */
export function requeueLostUsageLimitRetries(
  runs: AutomationRunWriter,
  rows: readonly AutomationRun[],
  now = Date.now()
): AutomationRun[] {
  for (const run of rows.filter(lostUsageLimitRetry)) {
    void runs
      .updateRun({
        runId: run.id,
        status: 'skipped_unavailable',
        ...waitingAgain(run.usageLimitAttempt ?? 1, now)
      })
      .catch((error: unknown) => console.warn('[automations] could not requeue a retry:', error))
  }
  return rows.filter((run) => !lostUsageLimitRetry(run))
}
