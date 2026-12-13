import { pegolottiAiSharingLaunchSettingsFingerprint } from '../../shared/pegolotti-ai-sharing'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import { preparePegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-coordinator'
import { repairableConnectorIncident } from '../pegolotti/connector-repair-task'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile
} from './pegolotti-connector-activation'

export async function pegolottiConnectorIncidentContext(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  incident: PegolottiLog,
  hasOrigin: () => boolean,
  allowPrepare = true
) {
  if (!repairableConnectorIncident(incident)) {
    return null
  }
  const profile = state.activeOrcaProfile
  const settingsStore = state.store
  const sharingKey = () =>
    settingsStore &&
    JSON.stringify([
      pegolottiAiSharingLaunchSettingsFingerprint(settingsStore.getSettings()),
      settingsStore.getSettings().pegolottiAiSharingConsents
    ])
  const authorizedSettings = sharingKey()
  const baseCurrent = () =>
    Boolean(
      settingsStore?.isPegolottiDesktopProfile() &&
      state.store === settingsStore &&
      state.runtime === runtime &&
      state.activeOrcaProfile === profile &&
      profile?.profile.id === profileId &&
      hasOrigin() &&
      sharingKey() === authorizedSettings
    )
  const assertBase = () => {
    if (!baseCurrent()) {
      throw new Error('Le profil ou le compte IA du connecteur a changé.')
    }
  }
  assertBase()
  const directory = pegolottiConnectorDirectoryForProfile(profileId)
  const store = pegolottiConnectorStoreForProfile(profileId)
  const initialRevision = store.revision()
  const active = await store.activeDelivery(incident.supplierId)
  assertBase()
  if (!active || store.revision() !== initialRevision) {
    throw new Error('Le connecteur actif a changé.')
  }
  let snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, logs)
  let coordinator = snapshot?.coordinators.find((entry) => entry.connectorMode === 'native')
  if (!coordinator && !allowPrepare) {
    return null
  }
  const required = await readPegolottiConnectorSharingRequirement(
    runtime,
    profileId,
    directory,
    () => settingsStore!.getSettings(),
    assertBase,
    coordinator
  )
  assertBase()
  if (required) {
    throw new Error(
      'Configure le compte IA et le partage des données dans Configurer Pegolotti avant de réparer le connecteur.'
    )
  }
  coordinator ??= await preparePegolottiConnectorCoordinator(
    runtime,
    profileId,
    directory,
    assertBase
  )
  assertBase()
  snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, logs)
  if (
    !snapshot?.isCurrent() ||
    !snapshot.coordinators.some(
      (entry) =>
        entry.connectorMode === 'native' &&
        entry.runId === coordinator.runId &&
        entry.sessionId === coordinator.sessionId &&
        entry.workspaceId === coordinator.workspaceId
    )
  ) {
    throw new Error('La coordination du connecteur a changé.')
  }
  if ((await store.activeDelivery(incident.supplierId))?.dispatchId !== active.dispatchId) {
    throw new Error('Le connecteur actif a changé.')
  }
  const currentSnapshot = snapshot
  const isCurrent = () => baseCurrent() && currentSnapshot.isCurrent()
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('Le profil ou la livraison du connecteur a changé.')
    }
  }
  assertCurrent()
  return {
    business: true as const,
    runtime,
    profileId,
    logs,
    incident,
    coordinator,
    isCurrent,
    assertCurrent
  }
}
