import { join } from 'node:path'
import type { ConnectorWorkflowContext } from '../pegolotti/connector-workflow-authoring'
import type { EasyCmdActivationDiscovery } from '../pegolotti/connector-easycmd-activation'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import {
  PegolottiConnectorActivationStore,
  connectorStorageRevision,
  readRegisteredPegolottiConnectorCoordinators
} from '../pegolotti/database-worker/connector-storage-client'
import { followPegolottiConnectorActivations } from '../pegolotti/connector-candidate-activation'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import {
  expireConnectorPortalSession,
  getConnectorPortalDiscovery
} from '../pegolotti/connector-portal-onboarding'
import { verifyPersistedConnectorPrestaShopDocuments } from '../pegolotti/connector-document-observation'
import type { PegolottiMaintenanceCoordinator } from '../pegolotti/incident-orchestration'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { SupplierLoginRequired } from '../pegolotti/supplier-adapter'
import { verifySupplierConnectorLiveRead } from '../pegolotti/supplier-connectors'
import { verifySupplierConnectorAccount } from '../pegolotti/connector-activation-account'
import {
  connectorLiveCartTestIssue,
  freshConnectorWorkflowLiveProof
} from '../pegolotti/connector-workflow-live-proof'
import { connectorCartQualificationIssue } from '../pegolotti/connector-cart-qualification'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { connectorObservedDocumentIssues } from '../pegolotti/connector-observed-documents'
import {
  connectorObservedCapabilityIssues,
  ConnectorObservedManifestOmissions
} from '../pegolotti/connector-observed-capabilities'
import type { startConnectorWorkflowRecovery } from './pegolotti-connector-workflow-recovery'
import {
  startPegolottiAgentQueueRecovery,
  stopPegolottiAgentQueueRecovery
} from './pegolotti-agent-queue-recovery-schedule'

let activation:
  | {
      runtime: OrcaRuntimeService
      profileId: string
      profile: NonNullable<typeof state.activeOrcaProfile>
      service: ReturnType<typeof followPegolottiConnectorActivations>
      recovery: ReturnType<typeof startConnectorWorkflowRecovery>
      logs: PegolottiLogStore
    }
  | undefined

export function pegolottiConnectorStoreForProfile(
  profileId: string
): PegolottiConnectorActivationStore {
  return new PegolottiConnectorActivationStore(pegolottiConnectorDirectoryForProfile(profileId))
}

export function pegolottiConnectorDirectoryForProfile(profileId: string): string {
  return join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
}

export async function readPegolottiConnectorCoordinators(
  profileId: string,
  logs: PegolottiLogStore
): Promise<PegolottiMaintenanceCoordinator[]> {
  const authoring = await readRegisteredPegolottiConnectorCoordinators(
    pegolottiConnectorDirectoryForProfile(profileId)
  )
  const { coordinator: legacy } = await logs.maintenance()
  return [...authoring, legacy].filter((coordinator) => coordinator !== null)
}

export function stopPegolottiConnectorActivation(): void {
  activation?.recovery.stop()
  activation?.service.stop()
  stopPegolottiAgentQueueRecovery()
  activation = undefined
}

export function startPegolottiConnectorActivation(
  profileId: string,
  logs: PegolottiLogStore,
  startRecovery: typeof startConnectorWorkflowRecovery,
  onActivated: () => void,
  onReceipt?: (receipt: PegolottiConnectorReceipt) => void
): void {
  const runtime = state.runtime
  const profile = state.activeOrcaProfile
  if (!runtime || !profile || profile.profile.id !== profileId) {
    return
  }
  if (activation?.runtime === runtime && activation.profile === profile) {
    return
  }
  stopPegolottiConnectorActivation()
  const service = followPegolottiConnectorActivations({
    runtime,
    store: pegolottiConnectorStoreForProfile(profileId),
    coordinatorRevision: () =>
      logs.coordinatorRevision +
      connectorStorageRevision(pegolottiConnectorDirectoryForProfile(profileId), {}),
    coordinator: () =>
      state.runtime === runtime && state.activeOrcaProfile === profile
        ? readPegolottiConnectorCoordinators(profileId, logs)
        : [],
    async verifyLiveRead(taskId, manifest, isCurrent, recipe) {
      const request = readPegolottiConnectorTaskRequest(runtime, taskId)
      const current = () =>
        state.runtime === runtime && state.activeOrcaProfile === profile && isCurrent()
      if (!request || request.origin !== manifest.origin || !current()) {
        return false
      }
      const discovery = getConnectorPortalDiscovery(profileId, taskId)
      if (discovery?.origin === manifest.origin) {
        const issues = [
          ...connectorObservedDocumentIssues(manifest, discovery.readDocumentRequirements()),
          ...connectorObservedCapabilityIssues(manifest, discovery.readCapabilityRequirements())
        ]
        if (issues.length) {
          throw new ConnectorObservedManifestOmissions(issues)
        }
      }
      let validationCurrent = current
      try {
        const dispatch = runtime.getOrchestrationDb().getDispatchContext(taskId)
        const host = getStructuredAgentSessionHost()
        const sessionId = dispatch?.assignee_orca_session_id
        const record = sessionId && host?.deps.store.getRecord(sessionId)
        const owner =
          dispatch &&
          sessionId &&
          record &&
          !record.lease.unreconciled &&
          record.lease.claimStatus !== 'conflicted'
            ? { dispatchId: dispatch.id, sessionId, fence: record.lease.runtimeFence }
            : undefined
        const proofCurrent = () => {
          if (
            !sessionId ||
            !owner ||
            !host ||
            host !== getStructuredAgentSessionHost() ||
            !current()
          ) {
            return false
          }
          const currentRecord = host.deps.store.getRecord(sessionId)
          return (
            currentRecord?.lease.runtimeFence === owner.fence &&
            !currentRecord.lease.unreconciled &&
            currentRecord.lease.claimStatus !== 'conflicted'
          )
        }
        if (owner) {
          validationCurrent = proofCurrent
        }
        const store = pegolottiConnectorStoreForProfile(profileId)
        const native = !request.repair && dispatch ? await store.nativeCandidate(dispatch.id) : null
        const workflow = owner || native ? await store.readWorkflow(taskId, manifest.origin) : null
        if (!validationCurrent()) {
          return undefined
        }
        if (native) {
          if (native.taskId !== taskId || native.sessionId !== sessionId || !owner) {
            return false
          }
          const issue = connectorCartQualificationIssue(workflow, manifest, owner)
          if (issue) {
            throw new ConnectorObservedManifestOmissions([issue])
          }
        }
        const fresh =
          recipe && owner
            ? await freshConnectorWorkflowLiveProof({
                manifest,
                recipe,
                workflow,
                taskId,
                owner,
                current: proofCurrent,
                verifyAccount: () =>
                  verifySupplierConnectorAccount(profileId, manifest, proofCurrent)
              })
            : undefined
        if (!validationCurrent()) {
          return undefined
        }
        if (native && manifest.routes.cart && !fresh) {
          throw new ConnectorObservedManifestOmissions([connectorLiveCartTestIssue(workflow)])
        }
        const proof =
          fresh ?? (await verifySupplierConnectorLiveRead(profileId, manifest, validationCurrent))
        if (discovery?.origin === manifest.origin) {
          const issues = connectorObservedCapabilityIssues(
            manifest,
            discovery.readCapabilityRequirements(),
            proof
          )
          if (issues.length) {
            throw new ConnectorObservedManifestOmissions(issues)
          }
        }
        return validationCurrent() ? proof : undefined
      } catch (error) {
        if (!validationCurrent()) {
          return undefined
        }
        if (error instanceof SupplierLoginRequired) {
          expireConnectorPortalSession(profileId, taskId, manifest.origin)
          return undefined
        }
        throw error
      }
    },
    async verifyPrestaShopDocuments(taskId, manifest, isCurrent) {
      const orders = manifest.routes.orders
      const request = readPegolottiConnectorTaskRequest(runtime, taskId)
      if (!request || !orders || !isCurrent()) {
        return false
      }
      const discovery = getConnectorPortalDiscovery(profileId, taskId)
      try {
        const evidence = discovery
          ? await discovery.verifyPrestaShopDocuments(manifest.routes.account, orders, isCurrent)
          : await verifyPersistedConnectorPrestaShopDocuments(
              { ...request, profileId },
              manifest.routes.account,
              orders,
              isCurrent
            )
        return (
          isCurrent() &&
          (manifest.invoiceImport?.mode !== 'portal' || evidence.invoices === 'verified')
        )
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          return undefined
        }
        throw error
      }
    },
    onReceipt: (receipt) => {
      if (state.runtime !== runtime || state.activeOrcaProfile !== profile) {
        return
      }
      if (receipt.status === 'activated') {
        onActivated()
        // The stored workflow settles now, not at the next quiet sweep.
        if (activation?.runtime === runtime && activation.profile === profile) {
          activation.recovery.refresh()
        }
      }
      onReceipt?.(receipt)
    }
  })
  const current = () => state.runtime === runtime && state.activeOrcaProfile === profile
  startPegolottiAgentQueueRecovery(
    runtime,
    profileId,
    () => readPegolottiConnectorCoordinators(profileId, logs),
    current
  )
  const recovery = startRecovery(runtime, profileId, logs, current)
  activation = { runtime, profileId, profile, service, recovery, logs }
}

export function refreshPegolottiConnectorActivation(): void {
  activation?.service.refresh()
  activation?.recovery.refresh()
}

export function readPegolottiConnectorActivation(taskId: string) {
  return activation?.service.status(taskId) ?? null
}

export async function activatePegolottiEasyCmdConnector(
  profileId: string,
  taskId: string,
  dispatchId: string,
  isCurrent: (ownMutation?: boolean) => boolean,
  workflow: ConnectorWorkflowContext,
  observedDiscovery?: EasyCmdActivationDiscovery
): Promise<boolean> {
  const lease = activation
  const discovery = observedDiscovery ?? getConnectorPortalDiscovery(profileId, taskId)
  return lease?.profileId === profileId && discovery
    ? await lease.service.activateEasyCmd(
        taskId,
        dispatchId,
        discovery,
        (ownMutation) => activation === lease && isCurrent(ownMutation),
        {
          profileId,
          workflow,
          report: (event) => {
            if (activation === lease) {
              lease.logs.report(event)
            }
          }
        }
      )
    : false
}
