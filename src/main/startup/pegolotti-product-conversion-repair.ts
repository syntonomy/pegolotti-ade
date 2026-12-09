import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { mainProcessState as state } from './main-process-state'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const repaired = new WeakMap<object, Set<string>>()

export async function repairPegolottiProductConversions(
  profileId: string,
  botId: string,
  suppliers: readonly PegolottiLiveSupplierId[]
): Promise<void> {
  const { runtime, activeOrcaProfile: profile } = state
  const service = getPegolottiServiceForProfile(profileId)
  const key = JSON.stringify([botId, suppliers.toSorted()])
  if (repaired.get(service)?.has(key)) {
    return
  }
  const assertCurrent = () => {
    const bot = runtime?.bots.list().find(({ id }) => id === botId)
    if (
      !runtime ||
      !runtime.bots.enabled() ||
      state.runtime !== runtime ||
      state.activeOrcaProfile !== profile ||
      profile?.profile.id !== profileId ||
      service !== getPegolottiServiceForProfile(profileId) ||
      !bot ||
      bot.paused ||
      bot.agent !== 'codex' ||
      !isPegolottiAssistantPermissionMode(bot.permissionMode) ||
      !suppliers.every((id) => hasPegolottiSupplierReadAccess(bot, id))
    ) {
      throw new Error('Les autorisations de la correction des conversions ont changé.')
    }
  }
  assertCurrent()
  await withPegolottiDatabaseAuthority(assertCurrent, () =>
    service.restaurantStore.productProposals.repairReviewedConversions(botId, suppliers)
  )
  const scopes = repaired.get(service) ?? new Set<string>()
  scopes.add(key)
  repaired.set(service, scopes)
}
