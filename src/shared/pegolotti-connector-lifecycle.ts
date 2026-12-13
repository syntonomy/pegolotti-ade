import * as z from 'zod'
import type { PegolottiConnectorId, PegolottiLiveSupplierId } from './pegolotti'
import type {
  PegolottiConnectorPortalStatus,
  PegolottiConnectorRequest,
  PegolottiConnectorRequestResult
} from './pegolotti-connector-checklist'
import type { PegolottiConnectorActivationStatus } from './pegolotti-maintenance-validation'

export const pegolottiConnectorContentVersionSchema = z
  .string()
  .regex(/^(?:[a-f\d]{40}|[a-f\d]{64}|sha256:[a-f\d]{64})$/u)

export type PegolottiConnectorLifecycleScope = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
}

export type PegolottiActiveConnectorVersion = {
  dispatchId: string
  commit: string
  revision: number
}

export type PegolottiConnectorLifecycle =
  | {
      status: 'active'
      /** Absent on confirmation cards saved before the origin was part of the lifecycle. */
      origin?: string
      version: PegolottiActiveConnectorVersion
      previous?: Pick<PegolottiActiveConnectorVersion, 'dispatchId' | 'commit'>
    }
  | { status: 'archived'; origin: string }

export type PegolottiArchiveConnectorRequest = PegolottiConnectorLifecycleScope &
  PegolottiActiveConnectorVersion & { supplierId: PegolottiConnectorId }

export type PegolottiArchiveConnectorResult = 'archived' | 'busy' | 'changed'

export type PegolottiRestoreConnectorRequest = PegolottiConnectorLifecycleScope &
  PegolottiActiveConnectorVersion & { previousDispatchId: string }

export type PegolottiRestoreConnectorResult = 'restored' | 'busy' | 'changed' | 'recipe-failed'

export type PegolottiConnectorLifecycleApi = {
  requestConnector(input: PegolottiConnectorRequest): Promise<PegolottiConnectorRequestResult>
  inspectConnectorCandidate(taskId: string): Promise<PegolottiConnectorActivationStatus>
  readConnectorPortalStatus(taskId: string): Promise<PegolottiConnectorPortalStatus | undefined>
  openConnectorPortal(taskId: string): Promise<void>
  connectorLifecycle?(
    input: PegolottiConnectorLifecycleScope
  ): Promise<PegolottiConnectorLifecycle | null>
  archiveConnector?(
    input: PegolottiArchiveConnectorRequest
  ): Promise<PegolottiArchiveConnectorResult>
  restoreConnector?(
    input: PegolottiRestoreConnectorRequest
  ): Promise<PegolottiRestoreConnectorResult>
}
