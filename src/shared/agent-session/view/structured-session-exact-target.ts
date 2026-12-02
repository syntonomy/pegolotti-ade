import type { OrchestrationPartyLocationResult } from '../../orchestration/orchestration-caller-status'
import type {
  StructuredSessionOpenFailure,
  StructuredSessionOpenSource,
  StructuredSessionOpenTarget
} from './open-structured-agent-session'

export type Located = OrchestrationPartyLocationResult | StructuredSessionOpenFailure

export function exactSenderTarget(
  source: Extract<StructuredSessionOpenSource, { kind: 'sender' }>,
  target: StructuredSessionOpenTarget
): boolean {
  const required = source.requireExactSession
  return (
    target.sessionId === source.party.orcaSessionId &&
    (typeof required !== 'object' || target.worktreeId === required.worktreeId)
  )
}
