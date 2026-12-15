// A bot run its agent's usage limit cut short loses no work: it settles as a skip, and the scheduler
// runs it again in its own row once the limit resets, a bounded number of times.
import type { Automation } from '../../shared/automations/automation-definition'
import {
  awaitsUsageLimitRetry,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import {
  AUTOMATION_RUN_RETRY_WAIT_COPY,
  automationRunFailure,
  type AutomationRunFailure,
  type AutomationRunFailureCode
} from '../../shared/automations/history/automation-run-failure-copy'
import { USAGE_LIMIT_CONTINUE_CHAIN_LIMIT } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { LookUsageLimit } from '../bots/bot-background-run-history'
import { USAGE_LIMIT_UNKNOWN_RESET_HOLD_MS } from '../bots/bot-look-around-failures'
import type { AutomationTriggerRunContext } from './automation-trigger-runs'
import type { AutomationRunWriter } from './run-history/run-writer'
import type { Store } from '../persistence/loading-store/store'

/** Attempts of one run, its first included; the last one a limit cuts short fails. */
export const USAGE_LIMIT_RUN_ATTEMPTS = USAGE_LIMIT_CONTINUE_CHAIN_LIMIT

/** A reset is reported to the minute; a retry right on it can meet the limit still in place. */
const RESET_MARGIN_MS = 60 * 1000

/** A retry refused at its claim waits about a tick, as one its tick refused waits for the next, then
 *  twice as long after each refusal in a row. */
const REFUSED_RETRY_DELAY_MS = 60 * 1000
const MAX_REFUSED_RETRY_DELAY_MS = 30 * 60 * 1000

/** Claim refusals in a row after which a retry stops waiting (about four hours of backoff): a runtime
 *  that keeps holding what the store admits, such as a WSL launch, would otherwise bounce it forever. */
export const RETRY_CLAIM_REFUSAL_LIMIT = 12

/** A run whose work is lost unless it runs again: an event's run and a wait's deadline run. Run now
 *  and a recurring schedule's slot (its next slot comes anyway) are not. */
function losesItsWork(
  automation: Pick<Automation, 'once'>,
  run: Pick<AutomationRun, 'trigger'>
): boolean {
  return run.trigger === 'event' || (run.trigger === 'scheduled' && !!automation.once)
}

/** Which attempt this dispatch of the run is, when a usage limit ending it runs it again: an event's
 *  run and a wait's deadline run lose their work otherwise. Null for Run now, a recurring schedule's
 *  slot (its next slot comes anyway) and a last attempt. */
export function usageLimitRetryAttempt(
  automation: Pick<Automation, 'once'>,
  run: Pick<AutomationRun, 'trigger' | 'usageLimitAttempt'>
): number | null {
  const attempt = run.usageLimitAttempt ?? 1
  return losesItsWork(automation, run) && attempt < USAGE_LIMIT_RUN_ATTEMPTS ? attempt : null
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

/** The same attempt waiting again, due at `retryAt`: a lost or refused retry consumes no attempt.
 *  Waiting for another `reason` than the usage limit names it, after the waiting state's own code. */
function waitingAgain(
  usageLimitAttempt: number,
  retryAt: number,
  reason: AutomationRunFailure
): AutomationRunFailure {
  return {
    error: `${reason.error} ${AUTOMATION_RUN_RETRY_WAIT_COPY}`,
    errorCode: 'usageLimited' satisfies AutomationRunFailureCode,
    errorParams: {
      ...reason.errorParams,
      attempt: usageLimitAttempt - 1,
      retryAt,
      reason: reason.errorCode ?? 'uncoded'
    }
  }
}

/** What a refusal at the claim records: a retry waits on as the same attempt, backing off, until
 *  refusals in a row reach the limit and it skips like any other run. */
export function claimRefusal(
  run: Pick<AutomationRun, 'usageLimitAttempt' | 'retryRefusals'>,
  failure: AutomationRunFailure,
  now = Date.now()
): AutomationRunFailure & Pick<AutomationRun, 'retryRefusals'> {
  const refusals = (run.retryRefusals ?? 0) + 1
  if (run.usageLimitAttempt === undefined || refusals > RETRY_CLAIM_REFUSAL_LIMIT) {
    return failure
  }
  const delay = Math.min(REFUSED_RETRY_DELAY_MS * 2 ** (refusals - 1), MAX_REFUSED_RETRY_DELAY_MS)
  return {
    ...waitingAgain(run.usageLimitAttempt, now + delay, failure),
    retryRefusals: refusals
  }
}

/** A run a restart caught before anything reached its agent, whose work would be lost: a retry not
 *  yet claimed, or a retry or lost-work run claimed whose dispatcher was never called. A pending
 *  first run is not, as an event a conversation turn took is recorded pending first. */
function requeuedAfterRestart(
  run: AutomationRun,
  automation: Pick<Automation, 'once'> | undefined
): boolean {
  if (run.status === 'pending') {
    return run.usageLimitAttempt !== undefined
  }
  // An earlier attempt's launch time stays on a retry, so only the phase tells this attempt's.
  return (
    run.status === 'dispatching' &&
    run.dispatchPhase === 'claimed' &&
    (run.usageLimitAttempt !== undefined || (!!automation && losesItsWork(automation, run)))
  )
}

/** Puts each such run back to waiting, due at once, so the next tick runs that same attempt;
 *  returns the other runs. */
export function requeueRunsLostToRestart(
  runs: AutomationRunWriter,
  store: Pick<Store, 'listAutomationRuns' | 'listAutomations'>,
  now = Date.now()
): AutomationRun[] {
  const rows = store.listAutomationRuns()
  const automations = store.listAutomations()
  const automation = (run: AutomationRun) => automations.find(({ id }) => id === run.automationId)
  const lost = rows.filter((run) => requeuedAfterRestart(run, automation(run)))
  for (const run of lost) {
    void runs
      .updateRun({
        runId: run.id,
        status: 'skipped_unavailable',
        ...waitingAgain(
          run.usageLimitAttempt ?? 1,
          now,
          automationRunFailure('appStoppedBeforeLaunch')
        )
      })
      .catch((error: unknown) => console.warn('[automations] could not requeue a run:', error))
  }
  return rows.filter((run) => !lost.includes(run))
}
