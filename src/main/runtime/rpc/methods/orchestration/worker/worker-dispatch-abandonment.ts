import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { releaseStructuredWorkerSession } from '../structured-workers/orchestration-structured-worker-session'
import { sessionIdFromStructuredWorkerIncarnation } from '../../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'

type AbandonRuntime = Pick<
  OrcaRuntimeService,
  | 'getOrchestrationDb'
  | 'getRuntimeId'
  | 'withdrawStaleChatMail'
  | 'notifyMessageArrived'
  | 'forgetStructuredSessionMail'
>

/** Settles a Dispatch as abandoned without touching its process, and withdraws what still targets it. */
export function abandonWorkerDispatchWithEffects(
  runtime: AbandonRuntime,
  dispatchId: string,
  abandonedBy?: string
) {
  const db = runtime.getOrchestrationDb()
  const abandoned = db.abandonWorkerDispatch(dispatchId, runtime.getRuntimeId(), abandonedBy)
  // Mail still queued as cards for the abandoned Dispatch must not run.
  runtime.withdrawStaleChatMail([`dispatch:${dispatchId}`])
  if (abandoned.disposition === 'context_only') {
    if (!abandoned.alreadySettled) {
      runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
    }
  } else if (abandoned.disposition === 'abandoned') {
    // Only the worker's own Dispatch settles the worker; a side task's parked mail stays.
    releaseStructuredWorkerSession(
      sessionIdFromStructuredWorkerIncarnation(
        db.getDispatchContextById(dispatchId)?.process_incarnation
      ),
      runtime
    )
    runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
  }
  return abandoned
}
