import type { PegolottiConnectorRequestCard } from './pegolotti-connector-request-card'
import type { PegolottiConnectorPortalStatus } from './pegolotti-connector-checklist'
import type { PegolottiLiveSupplierId } from './pegolotti'

export type PegolottiConnectorRequestTarget = {
  profileId: string
  runId: string
  taskId: string
  dispatchId: string | null
}

export type PegolottiConnectorRequestOverview = {
  card: PegolottiConnectorRequestCard
  observedAt?: number
  conversation?: { sessionId: string; worktreeId: string }
  failure?: string
  origin: string
  portal: string
  supplierId: PegolottiLiveSupplierId
  portalStatus?: PegolottiConnectorPortalStatus
  state: PegolottiConnectorRequestCard['task']['status'] | 'cancelled'
  target: PegolottiConnectorRequestTarget
  canCancel: boolean
  canRetry: boolean
  activationPending?: boolean
}

export type PegolottiConnectorRequestsOverview = {
  profileId: string
  requests: PegolottiConnectorRequestOverview[]
  truncated?: boolean
}

export type PegolottiConnectorRequestsApi = {
  connectorRequests: () => Promise<PegolottiConnectorRequestsOverview>
  cancelConnectorRequest: (
    target: PegolottiConnectorRequestTarget
  ) => Promise<PegolottiConnectorRequestsOverview>
  retryConnectorRequest: (
    target: PegolottiConnectorRequestTarget
  ) => Promise<PegolottiConnectorRequestsOverview>
}
