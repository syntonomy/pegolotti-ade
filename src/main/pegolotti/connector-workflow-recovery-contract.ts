import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ConnectorWorkflowStore } from './connector-workflow-authoring'
import type {
  PegolottiIncidentTaskReference,
  PegolottiMaintenanceCoordinator
} from './incident-orchestration'

export type ConnectorWorkflowRecoveryOutcome =
  | 'resumed'
  | 'busy'
  | 'waiting-user'
  | 'blocked'
  | 'unavailable'
  | 'resolved'

export type ConnectorWorkflowRecoveryPorts = {
  runtime: OrcaRuntimeService
  profileId: string
  store: ConnectorWorkflowStore
  current: () => boolean
  readReceipt: (
    dispatchId: string
  ) => PegolottiConnectorReceipt | null | Promise<PegolottiConnectorReceipt | null>
  prepare: (
    taskId: string,
    assertCurrent: () => void
  ) => Promise<
    | { state: 'ready'; authenticated: boolean }
    | { state: 'waiting-user' | 'unknown'; code?: string }
  >
  /** True once the trigger of a repair no longer holds, so there is nothing left to repair. */
  repairResolved?: (taskId: string, assertCurrent: () => void) => Promise<boolean>
  start: (
    coordinator: PegolottiMaintenanceCoordinator,
    task: PegolottiIncidentTaskReference,
    previousDispatchId: string | undefined,
    assertCurrent: () => void
  ) => Promise<void>
  publish: () => void
  /** The running app's commit; an engine limit blocked on another commit is retried once. */
  build?: string
  portalSignedIn?: (taskId: string) => boolean
  /** Set while the agent's last turn hit its AI usage limit and its queue waits for the quota. */
  quotaHold?: (sessionId: string) => Promise<{ resetsAt: number | null } | null>
  noticeBlocked?: (origin: string, code: string, since: number) => void
  afterActivatedImport?: (supplierId: string) => Promise<void>
  resumeCoordinator?: (
    coordinator: PegolottiMaintenanceCoordinator,
    dispatchId: string,
    assertCurrent: () => void
  ) => Promise<boolean>
}
