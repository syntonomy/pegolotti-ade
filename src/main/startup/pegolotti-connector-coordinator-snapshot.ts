import { connectorStorageRevision } from '../pegolotti/database-worker/connector-storage-client'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'

export async function readPegolottiCoordinatorSnapshot(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore
) {
  const profile = state.activeOrcaProfile
  if (state.runtime !== runtime || profile?.profile.id !== profileId) {
    return null
  }
  const directory = pegolottiConnectorDirectoryForProfile(profileId)
  const connectorRevision = connectorStorageRevision(directory)
  const coordinatorRevision = logs.coordinatorRevision
  const coordinators = await readPegolottiConnectorCoordinators(profileId, logs)
  const isCurrent = (ownMutation = false): boolean =>
    state.runtime === runtime &&
    state.activeOrcaProfile === profile &&
    (connectorStorageRevision(directory) === connectorRevision ||
      (ownMutation && connectorStorageRevision(directory) === connectorRevision + 1)) &&
    logs.coordinatorRevision === coordinatorRevision
  return isCurrent() ? { coordinators, isCurrent } : null
}
