import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import {
  catchUpConnectorDeliveryTerms,
  connectorInformationalPageReader
} from '../pegolotti/connector-delivery-terms-catch-up'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile
} from './pegolotti-connector-activation'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

/** Runs on the connector agents' own coordination, set up with the connectors, not on app maintenance. */
export async function resumeConnectorDeliveryTermsCatchUp(
  profileId: string,
  logs: PegolottiLogStore,
  runtime: OrcaRuntimeService,
  isActiveProfile: () => boolean
): Promise<void> {
  const settingsStore = state.store
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, logs)
  const coordinator = snapshot?.coordinators.find((entry) => entry.connectorMode === 'native')
  if (!settingsStore || !snapshot || !coordinator || !isActiveProfile()) {
    return
  }
  const isCurrent = () => isActiveProfile() && state.store === settingsStore && snapshot.isCurrent()
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('Le profil ou la coordination des connecteurs a changé.')
    }
  }
  const sharingRequired = await readPegolottiConnectorSharingRequirement(
    runtime,
    profileId,
    pegolottiConnectorDirectoryForProfile(profileId),
    () => settingsStore.getSettings(),
    assertCurrent,
    coordinator
  )
  if (sharingRequired || !isCurrent()) {
    return
  }
  await catchUpConnectorDeliveryTerms({
    runtime,
    coordinator,
    store: pegolottiConnectorStoreForProfile(profileId),
    connected: (id) => getPegolottiServiceForProfile(profileId).hasConnectedSupplierAccount(id),
    readPages: (delivery) => connectorInformationalPageReader(profileId, delivery.manifest),
    build: (await import('electron')).app.getVersion(),
    isCurrent
  })
}
