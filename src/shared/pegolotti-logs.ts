import type { PegolottiLiveSupplierId, PegolottiSupplierId } from './pegolotti'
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
  'startup',
  'cart',
  'agent'
] as const

export type PegolottiLogOperation = (typeof PEGOLOTTI_LOG_OPERATIONS)[number]
/** `activity` records a real write the owner should be able to trace, not a problem. */
export type PegolottiLogCategory = 'action' | 'warning' | 'incident' | 'activity'

/** A supplier operation that started at `startedAt` and finished without failing. */
export type PegolottiLogSuccess = {
  succeeded: readonly PegolottiLogOperation[]
  /** Absent for app-wide operations such as startup. */
  supplierId?: PegolottiSupplierId
  startedAt: string
  /** The invoice read or reviewed; only it closes an unreadable-invoice request. */
  invoiceId?: string
  /** The supplier was archived: none of its open episodes can still be acted on. */
  retired?: true
  /** Closes only these codes, for operations shared by unrelated episodes. */
  codes?: readonly PegolottiLogCode[]
  /** The catalogue reading a complete import ran on. */
  catalogueSourceVersion?: number
}

export function isPegolottiLogSuccess<T extends object>(
  event: T | PegolottiLogSuccess
): event is PegolottiLogSuccess {
  return 'succeeded' in event
}
export const PEGOLOTTI_LOG_PERIOD_DAYS = [1, 7, 30, 90] as const
/** An episode stays open until the same supplier operation succeeds after its last failure. */
export const PEGOLOTTI_LOG_RESOLUTIONS = ['open', 'resolved'] as const
export type PegolottiLogResolution = (typeof PEGOLOTTI_LOG_RESOLUTIONS)[number]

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
  'session-restore-failed': 'warning',
  'cart-changed': 'activity',
  'agent-usage-limit': 'warning',
  'agent-sharing-required': 'warning',
  'agent-question': 'warning',
  'agent-recovery-paused': 'warning',
  'agent-app-correction': 'warning',
  'agent-tool-failed': 'warning',
  'agent-task-closed': 'activity'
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
  resolvedAt?: string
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
  resolution?: PegolottiLogResolution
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
  /** A blocked task the owner cancelled, not one waiting on something. */
  cancelled?: true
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
