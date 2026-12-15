import { isDeepStrictEqual } from 'node:util'
import type { Automation } from '../../../shared/automations/automation-definition'
import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Store } from '../../persistence/loading-store/store'
import type { AutomationRunWriter } from '../run-history/run-writer'
import type {
  AutomationBotLauncher,
  AutomationLauncher,
  AutomationMainLauncher
} from '../launch/automation-launch'
import type { AutomationLaunchContext } from './automation-launch-runner'
import { AutomationDispatchRefusedError, runAutomationLaunch } from './automation-launch-runner'
import type {
  AutomationRepoRunTarget,
  AutomationRunTargetResult
} from '../ownership/run-target-resolution'
import type { AutomationBotRunTarget } from '../bot-run-target'
import {
  canDispatchTo,
  describeScheduledRefusal,
  describeStoppedWslDistroRefusal
} from './dispatch-refusal'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../../shared/automations/history/automation-run-failure-copy'
import {
  isOrcadFencedAutomation,
  ORCAD_FENCED_AUTOMATION
} from '../ownership/orcad-fenced-automation'
import { AutomationDispatchCancelledError } from './automation-dispatch-cancelled-error'
import { claimRefusal } from '../automation-usage-limit-retry'

export { AutomationDispatchCancelledError }

type RunTarget = Extract<AutomationRunTargetResult, { ok: true }>

export type AutomationActionDispatcher = (
  automation: Automation,
  run: AutomationRun
) => Promise<Omit<AutomationDispatchResult, 'runId'>>

type DispatchContext = Pick<
  AutomationLaunchContext,
  'runPrecheck' | 'markDispatchResult' | 'watchRun'
> & {
  store: Store
  runs: AutomationRunWriter
  isActive(): boolean
  /** Read at each check: a window graph can close while the claim is acknowledged. */
  launcher(): AutomationLauncher | null
  botDispatcher: AutomationBotLauncher | null
  chatDispatcher?: AutomationLauncher | null
  actionDispatcher?: AutomationActionDispatcher | null
  resolveTarget(automation: Automation): AutomationRunTargetResult
  /** A claimed run skipped before launch; repeats of one refusal fold before the claim. */
  onRunRefused?(automation: Automation, error: string): void
}

function definition(automation: Automation) {
  const { lastRunAt: _last, updatedAt: _updated, nextRunAt: _next, ...configured } = automation
  return configured
}

function destination(target: RunTarget) {
  if ('action' in target) {
    return target.action
  }
  if ('bot' in target) {
    return { cwd: target.cwd, botId: target.bot.id, workspaceId: target.workspaceId }
  }
  return {
    cwd: target.cwd,
    repoId: target.repo.id,
    repoPath: target.repo.path,
    host: getRepoExecutionHostId(target.repo),
    setupId: target.setup?.id
  }
}

/** Claim durably, then recheck everything that an acknowledgement wait can invalidate. */
export async function requestAutomationDispatch(
  ctx: DispatchContext,
  automation: Automation,
  run: AutomationRun,
  expectedTarget: AutomationRunTargetResult
): Promise<AutomationRun> {
  const expectedDefinition = structuredClone(definition(automation))
  const expectedDestination = expectedTarget.ok ? destination(expectedTarget) : undefined
  const readRun = (): AutomationRun => {
    if (!ctx.isActive()) {
      throw new AutomationDispatchCancelledError(
        'The app stopped before this automation could launch.'
      )
    }
    const current = ctx.store.listAutomationRuns(automation.id).find((entry) => entry.id === run.id)
    if (!current || !ctx.store.listAutomations().some((entry) => entry.id === automation.id)) {
      throw new AutomationDispatchCancelledError(
        'The automation was removed before it could launch.'
      )
    }
    // A refusal row would change the fenced export; restart strands the run instead.
    if (isOrcadFencedAutomation(ctx.store, automation)) {
      throw new AutomationDispatchCancelledError(ORCAD_FENCED_AUTOMATION)
    }
    return current
  }
  const resolveCurrentTarget = (): AutomationRunTargetResult => {
    const current = ctx.store.listAutomations().find((entry) => entry.id === automation.id)
    if (!current || !isDeepStrictEqual(expectedDefinition, definition(current))) {
      return { ok: false, ...automationRunFailure('automationChanged') }
    }
    const target = ctx.resolveTarget(current)
    if (
      target.ok &&
      expectedDestination &&
      !isDeepStrictEqual(expectedDestination, destination(target))
    ) {
      return { ok: false, ...automationRunFailure('destinationChanged') }
    }
    return target
  }
  const refuse = (failure: AutomationRunFailure) => {
    ctx.onRunRefused?.(automation, failure.error)
    return ctx.runs.updateRun({
      runId: run.id,
      status: 'skipped_unavailable',
      workspaceId: automation.workspaceId,
      ...claimRefusal(run, failure)
    })
  }
  const returnDurable = async (current: AutomationRun) => {
    await ctx.store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
    return current
  }

  run = readRun()
  if (run.status !== 'pending') {
    return returnDurable(run)
  }
  let target = resolveCurrentTarget()
  const refusal = describeScheduledRefusal({
    target,
    canDispatch: canDispatchTo(
      {
        repo: Boolean(automation.surface === 'chat' ? ctx.chatDispatcher : ctx.launcher()),
        bot: Boolean(ctx.botDispatcher),
        action: Boolean(ctx.actionDispatcher)
      },
      target
    )
  })
  if (refusal || !target.ok) {
    return refuse(refusal ?? automationRunFailure('noDispatchHost'))
  }
  // The distro may have stopped since the tick decided; a manual run may start it.
  const stopped =
    run.trigger === 'scheduled' ? await describeStoppedWslDistroRefusal(ctx.store, target) : null
  if (stopped) {
    return refuse(stopped)
  }
  await ctx.runs.updateRun({
    runId: run.id,
    status: 'dispatching',
    dispatchPhase: 'claimed',
    workspaceId: automation.workspaceId,
    error: null
  })

  run = readRun()
  if (run.status !== 'dispatching') {
    return returnDurable(run)
  }
  target = resolveCurrentTarget()
  // A WSL move can start while the durable claim is pending.
  const lateRefusal = describeScheduledRefusal({ target, canDispatch: true })
  if (lateRefusal || !target.ok) {
    return refuse(lateRefusal ?? automationRunFailure('noDispatchHost'))
  }
  // Durable before the dispatcher is called, so a restart tells a run that never reached its agent.
  const markDelivering = async (): Promise<void> => {
    if (readRun().status !== 'dispatching') {
      throw new AutomationDispatchCancelledError('The run changed before its agent could launch.')
    }
    await ctx.runs.updateRun({ runId: run.id, status: 'dispatching', dispatchPhase: 'delivering' })
    if (readRun().status !== 'dispatching') {
      throw new AutomationDispatchCancelledError('The run changed before its agent could launch.')
    }
  }
  if ('action' in target && ctx.actionDispatcher) {
    await markDelivering()
    const result = await ctx.actionDispatcher(automation, run)
    const current = readRun()
    return current.status === 'dispatching'
      ? ctx.runs.updateRun({ ...result, runId: run.id })
      : returnDurable(current)
  }
  // Launch in main, rechecking what a long precheck can invalidate.
  const launchInMain = <Target extends RunTarget>(
    launchTarget: Target,
    dispatcher: AutomationMainLauncher<Target>,
    sameKind: (latest: RunTarget) => latest is Target
  ) =>
    runAutomationLaunch({
      ...ctx,
      automation,
      run,
      target: launchTarget,
      // The status check and the store write share one synchronous step, so a settled run stays settled.
      transition: (result) => {
        const current = readRun()
        return current.status === 'dispatching'
          ? { applied: true, run: ctx.runs.updateRun({ runId: run.id, ...result }) }
          : { applied: false, run: returnDurable(current) }
      },
      dispatcher: async (request) => {
        if (readRun().status !== 'dispatching') {
          throw new AutomationDispatchCancelledError(
            'The run changed before its agent could launch.'
          )
        }
        const latestTarget = resolveCurrentTarget()
        if (!latestTarget.ok) {
          if ('bot' in launchTarget) {
            ctx.onRunRefused?.(automation, latestTarget.error)
          }
          // A destination paused, removed or changed during the precheck skips the run, as it would
          // at the claim; nothing reached the agent, so a retry waits again.
          const { ok: _ok, ...failure } = latestTarget
          throw new AutomationDispatchRefusedError(failure)
        }
        // Recheck WSL moves after a potentially long precheck so refusal remains a skip.
        const latestRefusal = describeScheduledRefusal({
          target: latestTarget,
          canDispatch: true
        })
        if (latestRefusal) {
          throw new AutomationDispatchRefusedError(latestRefusal)
        }
        // The destination check already refuses a changed kind; this narrows the type.
        if (!sameKind(latestTarget)) {
          throw new AutomationDispatchRefusedError(automationRunFailure('destinationChanged'))
        }
        await markDelivering()
        return dispatcher({ ...request, target: latestTarget })
      }
    })
  if ('bot' in target) {
    return ctx.botDispatcher
      ? launchInMain(
          target,
          ctx.botDispatcher,
          (latest): latest is AutomationBotRunTarget => 'bot' in latest
        )
      : refuse(automationRunFailure('noDispatchHost'))
  }
  const dispatcher = automation.surface === 'chat' ? ctx.chatDispatcher : ctx.launcher()
  return dispatcher && 'repo' in target
    ? launchInMain(
        target,
        dispatcher,
        (latest): latest is AutomationRepoRunTarget => 'repo' in latest
      )
    : refuse(automationRunFailure('noDispatchHost'))
}
