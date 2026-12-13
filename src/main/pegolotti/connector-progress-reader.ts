import type {
  AgentSessionHistoryRequest,
  AgentSessionHistoryResult
} from '../../shared/agent-session/agent-session-wire'
import type { AgentJournalCursor } from '../../shared/agent-session/journal/agent-session-journal-identity'
import { connectorProgressEvent, type ConnectorProgressEvent } from './connector-progress-events'
import { projectConnectorProgress, type ConnectorProgressScope } from './connector-progress'
import { connectorAgentPlan, type ConnectorAgentPlan } from './connector-agent-plan'

type History = (request: AgentSessionHistoryRequest) => Promise<AgentSessionHistoryResult>
type Entry = {
  events: Map<string, ConnectorProgressEvent>
  plans: Map<string, ConnectorAgentPlan>
  cursor?: AgentJournalCursor
  readAt: number
  pending?: Promise<void>
  before?: AgentJournalCursor
  backfillPages?: number
  forwardPending?: boolean
}

function historyPending(entry: Entry): boolean {
  return entry.forwardPending === true || Boolean(entry.before && (entry.backfillPages ?? 0) < 4)
}

function retainProgressEvents(entry: Entry) {
  const ordered = [...entry.events.values()].sort((a, b) => a.sequence - b.sequence)
  const retained = new Set(ordered.slice(-96).map((event) => event.itemId))
  for (const event of ordered.filter((event) => event.validated).slice(-4)) {
    retained.add(event.itemId)
  }
  const milestones = new Map<string, string>()
  for (const event of ordered) {
    milestones.set(`step:${event.step.id}`, event.itemId)
    if (event.manifestDigest !== undefined) {
      milestones.set('manifest', event.itemId)
    }
    if (event.connectionVerified) {
      milestones.set('connection-proof', event.itemId)
    }
    for (const capability of event.capabilities) {
      for (const phase of ['discovery', 'script', 'test'] as const) {
        if (capability.phases[phase] !== 'pending') {
          milestones.set(`${capability.id}:${phase}`, event.itemId)
        }
      }
    }
  }
  for (const id of milestones.values()) {
    retained.add(id)
  }
  for (const event of ordered) {
    if (!retained.has(event.itemId)) {
      entry.events.delete(event.itemId)
    }
  }
}

export function createConnectorProgressReader(history: History, now = Date.now) {
  const entries = new Map<string, Entry>()
  return async (scope: ConnectorProgressScope, allowRead = true) => {
    const key = JSON.stringify([
      scope.profileId,
      scope.taskId,
      scope.dispatchId,
      scope.sessionId,
      scope.startedAt
    ])
    let entry = entries.get(key)
    if (!entry) {
      entry = { events: new Map(), plans: new Map(), readAt: -Infinity }
      entries.set(key, entry)
      while (entries.size > 64) {
        entries.delete(entries.keys().next().value!)
      }
    }
    const active = scope.state === 'dispatched' || scope.activationPending || historyPending(entry)
    const mayRead =
      allowRead && scope.sessionId && scope.dispatchId && Number.isFinite(scope.startedAt)
    if (mayRead && now() - entry.readAt >= (active ? 3_000 : 60_000)) {
      const current = entry
      const sessionId = scope.sessionId!
      current.pending ??= (async () => {
        try {
          const result = await history({
            sessionId,
            direction: current.cursor ? 'after' : 'tail',
            ...(current.cursor && { cursor: current.cursor }),
            limit: 128
          })
          if (result.page.sessionId !== sessionId) {
            return
          }
          if (!result.ok) {
            current.events.clear()
            current.plans.clear()
          }
          const collect = (page: typeof result.page) => {
            for (const id of page.removedItemIds) {
              current.events.delete(id)
              current.plans.delete(id)
            }
            for (const item of page.items) {
              if (item.observedAt < scope.startedAt!) {
                continue
              }
              const plan = connectorAgentPlan(item)
              const previousPlan = current.plans.get(item.itemId)
              if (plan && (!previousPlan || previousPlan.revision <= plan.revision)) {
                current.plans.set(item.itemId, plan)
              } else if (!plan && previousPlan && previousPlan.revision <= item.revision) {
                current.plans.delete(item.itemId)
              }
              const event = connectorProgressEvent(item)
              if (!event) {
                continue
              }
              const previous = current.events.get(event.itemId)
              if (!previous || previous.revision <= event.revision) {
                current.events.set(event.itemId, event)
              }
            }
          }
          collect(result.page)
          current.forwardPending = result.page.hasNewer
          current.cursor = result.page.window.nextCursor
          if (result.page.direction === 'tail') {
            current.cursor = result.page.liveCursor ?? current.cursor
          }
          if (result.page.direction === 'tail' || !result.ok) {
            current.before = result.page.hasOlder
              ? (result.page.window.oldest ?? undefined)
              : undefined
            current.backfillPages = 0
          }
          if (current.before && (current.backfillPages ?? 0) < 4) {
            current.backfillPages = (current.backfillPages ?? 0) + 1
            const older = await history({
              sessionId,
              direction: 'before',
              cursor: current.before,
              limit: 128
            })
            if (older.ok && older.page.sessionId === sessionId) {
              collect(older.page)
              current.before = older.page.hasOlder ? older.page.window.nextCursor : undefined
            }
          }
          current.readAt = now()
          retainProgressEvents(current)
          for (const plan of [...current.plans.values()]
            .sort((a, b) => b.sequence - a.sequence)
            .slice(8)) {
            current.plans.delete(plan.itemId)
          }
        } catch {
          // A missing journal leaves lifecycle evidence available; it cannot prove a failed capability.
          current.readAt = now()
          retainProgressEvents(current)
        }
      })().finally(() => {
        current.pending = undefined
      })
    }
    await entry.pending
    const plan = [...entry.plans.values()].sort((a, b) => b.sequence - a.sequence)[0]?.list
    return {
      ...projectConnectorProgress(
        scope,
        [...entry.events.values()].sort((a, b) => a.sequence - b.sequence)
      ),
      ...(plan && { agentPlan: plan }),
      ...(historyPending(entry) && { historyPending: true })
    }
  }
}
