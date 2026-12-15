import { botRefKey } from '@/lib/bot-hosts'
import type { StructuredAgentSessionStatusFeedOwner } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { AgentSessionStatusSummary } from '../../../../../shared/agent-session/agent-session-wire'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { worldActorWorkspaces } from './world-actor-workspaces'
import { worldToolActivity, type WorldToolActivity } from './world-tool-activity'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'

export type ActorActivity = Pick<
  PegolottiWorldActor,
  'state' | 'session' | 'invoiceBatchSupplierId' | 'observedAt' | 'usageLimit'
> &
  WorldToolActivity
export type SessionActivity = ActorActivity & { priority: number; at: number }
type ActivityFeed = Pick<
  StructuredAgentSessionStatusFeedOwner,
  'getSnapshot' | 'getSessionObservation'
>

/** Whether a usage-limited turn resumes by itself and when, or whether its resume was given up. */
function worldUsageLimit(
  session: AgentSessionStatusSummary
): NonNullable<PegolottiWorldActor['usageLimit']> {
  const cut = session.usageLimitContinue
  if (cut?.state === 'scheduled') {
    return { resumes: true, at: cut.continueAt ?? cut.resetsAt }
  }
  if (!cut && session.usageLimitRetry === 'retrying') {
    return { resumes: true }
  }
  // Off or cancelled by the person was never given up: only a failed resume or spent retries were.
  return {
    resumes: false,
    abandoned: cut?.state === 'failed' || (!cut && session.usageLimitRetry === 'abandoned')
  }
}

function readSessionActivity(
  session: AgentSessionStatusSummary,
  feed: ActivityFeed,
  hostId: ExecutionHostId
): SessionActivity {
  const { sessionId, status, turnOutcome } = session
  const evidence = {
    session: { sessionId, worktreeId: session.workspaceId, hostId },
    at: session.statusStartedAt ?? session.updatedAt
  }
  if (feed.getSessionObservation(sessionId) !== 'live') {
    return status === 'working' || status === 'attention'
      ? {
          ...evidence,
          priority: 1,
          state: 'waiting',
          action: 'État de la conversation à confirmer'
        }
      : { ...evidence, priority: 0, state: 'idle' }
  }
  if (status === 'attention' || session.awaitsAnswer) {
    return { ...evidence, priority: 3, state: 'waiting', action: 'Attend votre réponse' }
  }
  if (session.hostExecutionPhase === 'starting') {
    return { ...evidence, priority: 2, state: 'busy', action: 'Démarre la conversation' }
  }
  if (status === 'working') {
    const tool = worldToolActivity(session.toolName)
    return { ...evidence, priority: tool.portalSupplierId ? 4 : 2, state: 'busy', ...tool }
  }
  if (turnOutcome === 'unconfirmed') {
    return {
      ...evidence,
      priority: 0,
      state: 'waiting',
      action: 'État de la conversation à confirmer'
    }
  }
  if (turnOutcome === 'interruption') {
    return { ...evidence, priority: 0, state: 'error', action: 'Dernière exécution interrompue' }
  }
  if (turnOutcome === 'failure' && (session.usageLimited || session.usageLimitContinue)) {
    const usageLimit = worldUsageLimit(session)
    return {
      ...evidence,
      priority: 0,
      state: usageLimit.resumes ? 'waiting' : 'error',
      usageLimit
    }
  }
  if (turnOutcome === 'failure') {
    return { ...evidence, priority: 0, state: 'error', action: 'Dernière exécution en échec' }
  }
  return { ...evidence, priority: 0, state: 'idle' }
}

export function projectWorldSessionActivity(
  owners: ReturnType<typeof worldActorWorkspaces>,
  feeds: ReadonlyMap<ExecutionHostId, ActivityFeed>
): Map<string, SessionActivity> {
  const activities = new Map<string, SessionActivity>()
  for (const [hostId, workspaces] of owners) {
    const feed = feeds.get(hostId)
    for (const session of feed?.getSnapshot().values() ?? []) {
      const bot = workspaces.get(session.workspaceId)
      if (!bot || !feed) {
        continue
      }
      const key = botRefKey(bot)
      const next = readSessionActivity(session, feed, hostId)
      const previous = activities.get(key)
      if (
        next.priority > (previous?.priority ?? -1) ||
        (previous?.priority === next.priority && next.at > previous.at)
      ) {
        activities.set(key, next)
      }
    }
  }
  return activities
}
