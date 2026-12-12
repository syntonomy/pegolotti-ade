import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiDesktopSourceReview } from './pegolotti-maintenance-validation'
import type { PegolottiConnectorReviewProvenance } from './pegolotti-connector-review'

export const PEGOLOTTI_LOG_OPERATIONS = [
  'connection',
  'catalogue',
  'promotions',
  'collection',
  'orders',
  'invoice-list',
  'invoice-download',
  'invoice-analysis',
  'startup'
] as const

export type PegolottiLogOperation = (typeof PEGOLOTTI_LOG_OPERATIONS)[number]
export type PegolottiLogCategory = 'action' | 'warning' | 'incident'
export const PEGOLOTTI_LOG_PERIOD_DAYS = [1, 7, 30, 90] as const

export const PEGOLOTTI_LOG_CATEGORIES = {
  'login-required': 'action',
  'portal-access-denied': 'action',
  'invoice-unreadable': 'action',
  'product-unavailable': 'warning',
  'partial-coverage': 'warning',
  'download-deferred': 'warning',
  'temporary-unavailable': 'warning',
  'operation-failed': 'warning',
  'incompatible-response': 'incident',
  'pagination-inconsistent': 'warning',
  'startup-failed': 'incident',
  'session-restore-failed': 'warning'
} as const satisfies Record<string, PegolottiLogCategory>

export type PegolottiLogCode = keyof typeof PEGOLOTTI_LOG_CATEGORIES

export type PegolottiMetroInvoiceShape = {
  path: string[]
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'
}[]

export type PegolottiLog = {
  id: string
  code: PegolottiLogCode
  operation: PegolottiLogOperation
  supplierId: PegolottiLiveSupplierId | null
  category: PegolottiLogCategory
  build: string
  firstAt: string
  lastAt: string
  occurrences: number
  runId: string | null
  httpStatus: number | null
  retryAt: string | null
  lastInvoiceId?: string
  metroInvoiceShape?: PegolottiMetroInvoiceShape
  connectorReview?: PegolottiConnectorReviewProvenance
  task?: PegolottiLogTask | null
  connectorRepairAvailable?: true
}

export type PegolottiLogFilters = {
  id?: string
  supplierId?: PegolottiLiveSupplierId
  category?: PegolottiLogCategory
  operation?: PegolottiLogOperation
  periodDays?: (typeof PEGOLOTTI_LOG_PERIOD_DAYS)[number]
  offset?: number
  includeMaintenanceMetrics?: boolean
}

export type PegolottiMaintenanceMetrics = {
  incidentCount: number
  diagnostics: { completed: number; timed: number; medianMs: number | null; retries: number } | null
  verifiedCandidates: number
  installed: number
  restored: number
  reappearances: { count: number; trackedInstalls: number }
}

export type PegolottiLogPage = {
  items: PegolottiLog[]
  hasMore: boolean
  maintenanceMetrics?: PegolottiMaintenanceMetrics
}
export const PEGOLOTTI_LOG_PAGE_SIZE = 40

export type PegolottiLogTask = {
  runId: string
  taskId: string
  dispatchId?: string
  role?: 'connectors' | 'developer'
  status: 'pending' | 'ready' | 'dispatched' | 'completed' | 'failed' | 'blocked'
  sourceReview?: PegolottiDesktopSourceReview
  attempt?: {
    startedAt: string | null
    completedAt: string | null
    retry: boolean
  }
}

export type PegolottiMaintenanceCoordinator = {
  sessionId: string
  workspaceId: string
  runId: string
}

export type PegolottiMaintenanceSettings = {
  coordinator: PegolottiMaintenanceCoordinator | null
  automaticSince: string | null
}

export type PegolottiMaintenanceConversation = {
  sessionId: string
  workspaceId: string
  label: string
}
