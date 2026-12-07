import type { PegolottiConnectorRequestCard } from './pegolotti-connector-request-card'

export type PegolottiConnectorRequestOverview = {
  card: PegolottiConnectorRequestCard
  observedAt?: number
  conversation?: { sessionId: string; worktreeId: string }
  failure?: string
}

export type PegolottiConnectorRequestsOverview = {
  profileId: string
  requests: PegolottiConnectorRequestOverview[]
  truncated?: boolean
}
