import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiService } from '../pegolotti'
import type { runSupplierCollectionNow } from '../pegolotti/supplier-collection-now'
import { mainProcessState as state } from './main-process-state'

type SupplierCollectionRunner = (
  profileId: string,
  supplierId: PegolottiLiveSupplierId
) => ReturnType<typeof runSupplierCollectionNow>

let resolveService: (() => PegolottiService) | undefined
let collectSupplier: SupplierCollectionRunner | undefined
let prepareService: ((start?: boolean) => Promise<PegolottiService>) | undefined

export function installPegolottiProfileService(
  read: () => PegolottiService,
  collect: SupplierCollectionRunner,
  prepare: (start?: boolean) => Promise<PegolottiService>
): void {
  resolveService = read
  collectSupplier = collect
  prepareService = prepare
}

export function getPegolottiServiceForProfile(profileId: string): PegolottiService {
  if (state.activeOrcaProfile?.profile.id !== profileId) {
    throw new Error('Ce profil Pegolotti n’est pas actif.')
  }
  if (!resolveService) {
    throw new Error('Le service Pegolotti est en cours de démarrage.')
  }
  return resolveService()
}

export function runPegolottiSupplierNow(profileId: string, supplierId: PegolottiLiveSupplierId) {
  getPegolottiServiceForProfile(profileId)
  if (!collectSupplier) {
    throw new Error('La collecte Pegolotti est en cours de démarrage.')
  }
  return collectSupplier(profileId, supplierId)
}

export async function preparePegolottiServiceForProfile(
  profileId: string
): Promise<PegolottiService> {
  const profile = state.activeOrcaProfile
  if (profile?.profile.id !== profileId || !prepareService) {
    throw new Error('Ce profil Pegolotti n’est pas actif.')
  }
  const service = await prepareService()
  if (state.activeOrcaProfile !== profile || resolveService?.() !== service) {
    throw new Error('Le profil Pegolotti a changé pendant le démarrage.')
  }
  return service
}
