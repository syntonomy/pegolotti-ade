import type { PegolottiConnectorActivationStore as ConnectorStore } from '../connector-activation-store'
import type { PegolottiMaintenanceCoordinator } from '../incident-orchestration'
import { PegolottiDatabaseClient, PEGOLOTTI_DATABASE_OPERATIONS } from './pegolotti-database-client'
import type { AsyncDatabaseMethods } from './pegolotti-database-protocol'
import { disposeSupplierLoginDestinationStorage } from './supplier-login-destination-client'

const clients = new Map<string, PegolottiDatabaseClient>()
const revisions = new Map<string, number>()
export function connectorStorageRevision(root: string): number {
  return revisions.get(root) ?? 0
}
function invalidateRevision(root: string): void {
  revisions.set(root, connectorStorageRevision(root) + 1)
}
function clientFor(root: string): PegolottiDatabaseClient {
  let client = clients.get(root)
  if (!client) {
    client = new PegolottiDatabaseClient(
      { root },
      undefined,
      undefined,
      60_000,
      (target, operation) => {
        if (target !== 'connectors' || operation !== 'saveWorkflow') {
          invalidateRevision(root)
        }
      }
    )
    clients.set(root, client)
  }
  return client
}

type Remote = AsyncDatabaseMethods<
  ConnectorStore,
  (typeof PEGOLOTTI_DATABASE_OPERATIONS.connectors)[number]
>
export class PegolottiConnectorActivationStore {
  readonly revision: () => number
  readonly activated: Remote['activated']
  readonly read: Remote['read']
  readonly deliveryOutcomes: Remote['deliveryOutcomes']
  readonly activeDelivery: Remote['activeDelivery']
  readonly archived: Remote['archived']
  readonly archiveOrigin: Remote['archiveOrigin']
  readonly previousDelivery: Remote['previousDelivery']
  readonly readSchedulePause: Remote['readSchedulePause']
  readonly completeScheduleResume: Remote['completeScheduleResume']
  readonly revisionForOrigin: Remote['revisionForOrigin']
  readonly complete: Remote['complete']
  readonly stageNativeCandidate: Remote['stageNativeCandidate']
  readonly nativeCandidate: Remote['nativeCandidate']
  readonly readWorkflow: Remote['readWorkflow']
  readonly readLatestWorkflow: Remote['readLatestWorkflow']
  readonly readOriginWorkflows: Remote['readOriginWorkflows']
  readonly hasOpenCartRecovery: Remote['hasOpenCartRecovery']
  readonly readOpenCartRecoveryWorkflows: Remote['readOpenCartRecoveryWorkflows']
  readonly saveWorkflow: Remote['saveWorkflow']
  constructor(root: string) {
    this.revision = () => connectorStorageRevision(root)
    const remote = clientFor(root).methods<ConnectorStore, keyof Remote>(
      'connectors',
      PEGOLOTTI_DATABASE_OPERATIONS.connectors
    )
    this.activated = remote.activated
    this.read = remote.read
    this.deliveryOutcomes = remote.deliveryOutcomes
    this.activeDelivery = remote.activeDelivery
    this.archived = remote.archived
    this.archiveOrigin = remote.archiveOrigin
    this.previousDelivery = remote.previousDelivery
    this.readSchedulePause = remote.readSchedulePause
    this.completeScheduleResume = remote.completeScheduleResume
    this.revisionForOrigin = remote.revisionForOrigin
    this.complete = remote.complete
    this.stageNativeCandidate = remote.stageNativeCandidate
    this.nativeCandidate = remote.nativeCandidate
    this.readWorkflow = remote.readWorkflow
    this.readLatestWorkflow = remote.readLatestWorkflow
    this.readOriginWorkflows = remote.readOriginWorkflows
    this.hasOpenCartRecovery = remote.hasOpenCartRecovery
    this.readOpenCartRecoveryWorkflows = remote.readOpenCartRecoveryWorkflows
    this.saveWorkflow = remote.saveWorkflow
  }
}

export function readActivatedPegolottiConnectors(root: string) {
  return new PegolottiConnectorActivationStore(root).activated()
}
export function reservePegolottiConnectorSession(root: string, mode?: 'native'): Promise<string> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the worker registration operation returns the validated session id from the original store.
  return clientFor(root).call('connectorRegistration', 'reserve', [mode]) as Promise<string>
}
export function readRegisteredPegolottiConnectorCoordinators(
  root: string
): Promise<PegolottiMaintenanceCoordinator[]> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the worker returns the registration store's validated coordinators.
  return clientFor(root).call('connectorRegistration', 'readAll', []) as Promise<
    PegolottiMaintenanceCoordinator[]
  >
}
export function readPegolottiConnectorCoordinator(
  root: string
): Promise<PegolottiMaintenanceCoordinator | null> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the worker registration operation returns the original store's parsed coordinator.
  return clientFor(root).call(
    'connectorRegistration',
    'read',
    []
  ) as Promise<PegolottiMaintenanceCoordinator | null>
}
export async function savePegolottiConnectorCoordinator(
  root: string,
  coordinator: PegolottiMaintenanceCoordinator
): Promise<void> {
  await clientFor(root).call('connectorRegistration', 'save', [coordinator])
}
export function disposePegolottiConnectorStorage(root: string): void {
  disposeSupplierLoginDestinationStorage(root)
  const client = clients.get(root)
  if (client) {
    client.dispose()
  } else {
    invalidateRevision(root)
  }
  clients.delete(root)
}
export type { ActivatedPegolottiConnector } from '../connector-activation-store'
