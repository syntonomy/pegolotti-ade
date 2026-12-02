import type { PegolottiConnectorRequestCard } from './pegolotti-connector-request-card'
import type { PegolottiLog } from './pegolotti-logs'

export const PEGOLOTTI_ORCHESTRATED_WORK_CHANNEL = 'pegolotti:orchestratedWork'

export type PegolottiOrchestratedRole = 'connectors' | 'developer'

export type PegolottiOrchestratedWorkTarget = {
  profileId: string
  runId: string
  taskId: string
  dispatchId: string
}

export type PegolottiOrchestratedWork = PegolottiOrchestratedWorkTarget & {
  role: PegolottiOrchestratedRole
  state: 'working' | 'waiting' | 'blocked' | 'awaiting-answer' | 'live' | 'unverified'
  observedAt?: number
  conversation: { sessionId: string; worktreeId: string } | null
  task:
    | { kind: 'connector-request'; card: PegolottiConnectorRequestCard }
    | { kind: 'incident'; log: Omit<PegolottiLog, 'metroInvoiceShape'> }
}

export type PegolottiOrchestratedWorkUpdate = {
  profileId: string
  activity: {
    coordinatorSessionIds: string[]
    work: PegolottiOrchestratedWork[]
  } | null
}

export function samePegolottiOrchestratedWork(
  left: PegolottiOrchestratedWorkTarget,
  right: PegolottiOrchestratedWorkTarget
): boolean {
  return (
    left.profileId === right.profileId &&
    left.runId === right.runId &&
    left.taskId === right.taskId &&
    left.dispatchId === right.dispatchId
  )
}
