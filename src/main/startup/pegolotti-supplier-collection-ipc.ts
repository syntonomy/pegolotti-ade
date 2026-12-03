import { ipcMain } from 'electron'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiSupplierCollectionActivityUpdate,
  PegolottiSupplierWorkDetailUpdate
} from '../../shared/pegolotti-supplier-collection-activity'
import type { PegolottiService } from '../pegolotti'
import {
  readSupplierCollectionActivity,
  readSupplierWorkDetail
} from '../pegolotti/supplier-collection-activity'
import type { runSupplierCollectionNow } from '../pegolotti/supplier-collection-now'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'

export function registerPegolottiSupplierCollectionIpc(
  readService: (profileId: string) => PegolottiService | null,
  runCollection: (
    profileId: string,
    supplierId: PegolottiLiveSupplierId
  ) => ReturnType<typeof runSupplierCollectionNow>
): void {
  ipcMain.handle(
    'pegolotti:supplierCollectionActivity',
    async (event): Promise<PegolottiSupplierCollectionActivityUpdate> => {
      requirePegolottiMainWindow(event)
      const profileId = requirePegolottiActiveProfile()
      const service = readService(profileId)
      return {
        profileId,
        activity: service ? await readSupplierCollectionActivity(service, state.store) : null
      }
    }
  )
  ipcMain.handle(
    'pegolotti:supplierWorkDetail',
    async (event, id: unknown): Promise<PegolottiSupplierWorkDetailUpdate> => {
      requirePegolottiMainWindow(event)
      if (!isPegolottiLiveSupplierId(id)) {
        throw new Error('Fournisseur inconnu.')
      }
      const profileId = requirePegolottiActiveProfile()
      const service = readService(profileId)
      return {
        profileId,
        activity: service ? await readSupplierWorkDetail(service, state.store, id) : null
      }
    }
  )
  ipcMain.handle('pegolotti:sync', async (event, id: unknown) => {
    requirePegolottiMainWindow(event)
    const profileId = requirePegolottiActiveProfile()
    if (!isPegolottiLiveSupplierId(id)) {
      throw new Error('Fournisseur inconnu.')
    }
    const started = await runCollection(profileId, id)
    if (started.kind === 'local') {
      return started.snapshot
    }
    const service = readService(profileId)
    if (!service) {
      throw new Error('Ce profil Pegolotti n’est pas actif.')
    }
    return service.snapshot()
  })
}
