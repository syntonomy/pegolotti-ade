import type { PegolottiConnectorRequestCard } from './pegolotti-connector-request-card'
import type {
  PegolottiConnectorPortalStatus,
  PegolottiConnectorRequestResult
} from './pegolotti-connector-checklist'
import type { PegolottiConnectorReviewInput } from './pegolotti-connector-review'
import type { PegolottiLiveSupplierId } from './pegolotti'
import type { ConnectorWorkflowSummary } from './pegolotti-connector-workflow'
import type { PegolottiConnectorProgress } from './pegolotti-connector-progress'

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
  repair?: true
  portalStatus?: PegolottiConnectorPortalStatus
  state: PegolottiConnectorRequestCard['task']['status'] | 'cancelled'
  target: PegolottiConnectorRequestTarget
  canCancel: boolean
  canRetry: boolean
  activationPending?: boolean
  progress?: PegolottiConnectorProgress
  workflow?: ConnectorWorkflowSummary
}

export type PegolottiConnectorRequestsOverview = {
  profileId: string
  requests: PegolottiConnectorRequestOverview[]
  truncated?: boolean
}

export type PegolottiConnectorRequestsApi = {
  requestConnectorReview: (
    input: PegolottiConnectorReviewInput
  ) => Promise<PegolottiConnectorRequestResult>
  connectorRequests: () => Promise<PegolottiConnectorRequestsOverview>
  cancelConnectorRequest: (
    target: PegolottiConnectorRequestTarget
  ) => Promise<PegolottiConnectorRequestsOverview>
  retryConnectorRequest: (
    target: PegolottiConnectorRequestTarget
  ) => Promise<PegolottiConnectorRequestsOverview>
  confirmConnectorCartChecked: (
    target: PegolottiConnectorRequestTarget
  ) => Promise<PegolottiConnectorRequestsOverview>
}
