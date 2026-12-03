import type { PegolottiCommercialExtensionId } from '../../shared/pegolotti-commercial-extensions'
import { preparePegolottiCommercialExtensionCheck } from '../pegolotti/commercial-extensions'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

export async function requirePegolottiCommercialAccess(
  id: PegolottiCommercialExtensionId,
  expectedProfileId?: string
): Promise<() => void> {
  const canAccess = await preparePegolottiCommercialAccess(id, expectedProfileId)
  function assertAccess(): void {
    if (!canAccess()) {
      throw new Error('Activez cette extension dans Extensions pour y accéder.')
    }
  }
  assertAccess()
  return assertAccess
}

export async function preparePegolottiCommercialAccess(
  id: PegolottiCommercialExtensionId,
  expectedProfileId?: string
): Promise<() => boolean> {
  const profileId = expectedProfileId ?? requirePegolottiActiveProfile()
  const profile = state.activeOrcaProfile
  const { store, pluginService } = state
  const isCurrent = () =>
    state.store === store &&
    state.activeOrcaProfile === profile &&
    profile?.profile.id === profileId
  function assertProfile(): void {
    if (!store || !isCurrent()) {
      throw new Error('Le profil Pegolotti a changé.')
    }
  }
  assertProfile()
  const isActive = pluginService
    ? await preparePegolottiCommercialExtensionCheck(pluginService, id)
    : () => false
  return () => {
    assertProfile()
    return state.pluginService === pluginService && isActive()
  }
}
