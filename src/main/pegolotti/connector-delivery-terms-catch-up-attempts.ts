import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'

/** The worker_done line by which the agent concludes the site publishes no delivery terms. */
export const connectorDeliveryTermsNonePublished = 'ADE_DELIVERY_TERMS=NONE_PUBLISHED'
export const connectorDeliveryTermsBuildPrefix = 'Version d’ADE du rattrapage : '

const hour = 60 * 60_000
const minimumRetryDelay = 24 * hour
const weeklyRetryDelay = 7 * 24 * hour

export type ConnectorDeliveryTermsAttempt = Pick<
  TaskRow,
  'status' | 'spec' | 'result' | 'created_at' | 'completed_at'
>

function attemptBuild({ spec }: ConnectorDeliveryTermsAttempt): string | null {
  const line = spec.split('\n').find((entry) => entry.startsWith(connectorDeliveryTermsBuildPrefix))
  return line ? line.slice(connectorDeliveryTermsBuildPrefix.length) : null
}

function endedAt(task: ConnectorDeliveryTermsAttempt): number {
  return Date.parse(exposeUtcTimestamp(task.completed_at ?? task.created_at) ?? '') || 0
}

/**
 * The catch-up attempt one active delivery is owed now, or null: while one runs or waits to resume, after the owner
 * cancelled one or the agent verified that no terms are published, and until an attempt that ended
 * without terms is a day old and either a week old or from an older build.
 */
export function connectorDeliveryTermsCatchUpAttempt(
  attempts: readonly ConnectorDeliveryTermsAttempt[],
  build: string,
  now: number
): number | null {
  if (
    attempts.some(
      (task) =>
        isPegolottiConnectorRequestCancelled(task) ||
        task.status === 'pending' ||
        task.status === 'dispatched' ||
        task.status === 'blocked' ||
        (task.status === 'completed' &&
          Boolean(task.result?.includes(connectorDeliveryTermsNonePublished)))
    )
  ) {
    return null
  }
  const ended = attempts.filter(({ status }) => status !== 'ready')
  if (attempts.some(({ status }) => status === 'ready')) {
    return ended.length
  }
  const latest = ended.reduce<ConnectorDeliveryTermsAttempt | null>(
    (last, task) => (!last || endedAt(task) > endedAt(last) ? task : last),
    null
  )
  if (!latest) {
    return 0
  }
  const elapsed = now - endedAt(latest)
  return elapsed >= minimumRetryDelay &&
    (elapsed >= weeklyRetryDelay || attemptBuild(latest) !== build)
    ? ended.length
    : null
}
