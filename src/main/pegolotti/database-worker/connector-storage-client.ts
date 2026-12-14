import { z } from 'zod'
import type { PegolottiConnectorActivationStore as ConnectorStore } from '../connector-activation-store'
import type { PegolottiMaintenanceCoordinator } from '../incident-orchestration'
import { samePegolottiCoordinator } from '../maintenance-coordinator-identity'
import { PegolottiDatabaseClient, PEGOLOTTI_DATABASE_OPERATIONS } from './pegolotti-database-client'
import type { AsyncDatabaseMethods } from './pegolotti-database-protocol'
import type { CONNECTOR_READ_OPERATIONS } from './pegolotti-database-read-operations'
import { disposeSupplierLoginDestinationStorage } from './supplier-login-destination-client'

const clients = new Map<string, PegolottiDatabaseClient>()
const revisions = new Map<string, { profile: number; keys: Map<string, number> }>()
export type ConnectorStorageScope = { origin?: string; taskId?: string }

// Without a scope, every write counts; a scope keeps only profile-wide writes and that supplier's.
export function connectorStorageRevision(root: string, scope?: ConnectorStorageScope): number {
  const bucket = revisions.get(root)
  if (!bucket) {
    return 0
  }
  if (!scope) {
    return [...bucket.keys.values()].reduce((sum, value) => sum + value, bucket.profile)
  }
  const key = (name: string | undefined) => (name ? (bucket.keys.get(name) ?? 0) : 0)
  return (
    bucket.profile +
    key(scope.origin && `origin:${scope.origin}`) +
    key(scope.taskId && `task:${scope.taskId}`)
  )
}
type ConnectorMutationScope = 'profile' | `origin:${string}` | `task:${string}`

function invalidateRevision(root: string, key: ConnectorMutationScope): void {
  const bucket = revisions.get(root) ?? { profile: 0, keys: new Map<string, number>() }
  revisions.set(root, bucket)
  if (key === 'profile') {
    bucket.profile++
  } else {
    bucket.keys.set(key, (bucket.keys.get(key) ?? 0) + 1)
  }
}
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null
const taskIdOf = (value: unknown): string | null =>
  text(z.object({ taskId: z.unknown() }).safeParse(value).data?.taskId)
const originOf = (value: unknown): string | null =>
  text(z.object({ origin: z.unknown() }).safeParse(value).data?.origin)

type ConnectorWrite = Exclude<
  (typeof PEGOLOTTI_DATABASE_OPERATIONS.connectors)[number],
  (typeof CONNECTOR_READ_OPERATIONS)[number]
>
const scoped = (prefix: 'origin' | 'task', value: string | null): ConnectorMutationScope =>
  value ? `${prefix}:${value}` : 'profile'
// Every connector write names its fence; null skips the bump. Reads never reach this table.
const CONNECTOR_WRITE_SCOPES: Record<
  ConnectorWrite,
  (args: readonly unknown[]) => ConnectorMutationScope | null
> = {
  saveWorkflow: () => null,
  archiveOrigin: (args) => scoped('origin', text(args[0])),
  completeScheduleResume: (args) => scoped('origin', text(args[0])),
  stageNativeCandidate: (args) => scoped('task', taskIdOf(args[0])),
  complete: (args) =>
    typeof args[1] === 'string'
      ? scoped('task', taskIdOf(args[0]))
      : scoped('origin', originOf(args[1]))
}
const isConnectorWrite = (operation: string): operation is ConnectorWrite =>
  Object.hasOwn(CONNECTOR_WRITE_SCOPES, operation)

// Anything unrecognised fences the whole profile.
function connectorMutationScope(
  target: string | undefined,
  operation: string | undefined,
  args: readonly unknown[] = []
): ConnectorMutationScope | null {
  if (target === 'connectorRegistration') {
    return operation === 'reserve' ? null : 'profile'
  }
  return target === 'connectors' && operation && isConnectorWrite(operation)
    ? CONNECTOR_WRITE_SCOPES[operation](args)
    : 'profile'
}
function clientFor(root: string): PegolottiDatabaseClient {
  let client = clients.get(root)
  if (!client) {
    client = new PegolottiDatabaseClient(
      { root },
      undefined,
      undefined,
      60_000,
      (target, operation, args) => {
        const key = target ? connectorMutationScope(target, operation, args) : 'profile'
        if (key) {
          invalidateRevision(root, key)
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
  readonly revision: (scope?: ConnectorStorageScope) => number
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
  readonly readRecoveryPauses: Remote['readRecoveryPauses']
  readonly saveWorkflow: Remote['saveWorkflow']
  constructor(root: string) {
    this.revision = (scope) => connectorStorageRevision(root, scope)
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
    this.readRecoveryPauses = remote.readRecoveryPauses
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
  const registered = await readRegisteredPegolottiConnectorCoordinators(root)
  if (registered.some((entry) => samePegolottiCoordinator(entry, coordinator))) {
    return
  }
  await clientFor(root).call('connectorRegistration', 'save', [coordinator])
}
export function disposePegolottiConnectorStorage(root: string): void {
  disposeSupplierLoginDestinationStorage(root)
  const client = clients.get(root)
  if (client) {
    client.dispose()
  } else {
    invalidateRevision(root, 'profile')
  }
  clients.delete(root)
}
export type { ActivatedPegolottiConnector } from '../connector-activation-store'
