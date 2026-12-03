import { findPegolottiPurchasingAssistant } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { PegolottiService } from '../pegolotti'
import { mainProcessState as state } from './main-process-state'
import { offerBasketPortalPreview } from './pegolotti-portal-preview-ipc'

export function observeBasketPortal(
  profileId: string,
  service: PegolottiService,
  isActive: () => boolean
) {
  let supplierId: PegolottiLiveSupplierId | undefined
  let stop: (() => void) | undefined
  function close(): void {
    const release = stop
    stop = undefined
    supplierId = undefined
    try {
      release?.()
    } catch {
      // A preview can fail during teardown after its window has closed.
    }
  }

  return {
    follow(next: PegolottiLiveSupplierId) {
      if (supplierId === next) {
        return
      }
      close()
      try {
        const runtime = state.runtime
        const profile = state.activeOrcaProfile
        if (!runtime?.bots.enabled() || !isActive()) {
          return
        }
        const bot = findPegolottiPurchasingAssistant(runtime.bots.list())
        if (!bot || bot.paused) {
          return
        }
        supplierId = next
        stop = offerBasketPortalPreview({
          profileId,
          botId: bot.id,
          supplierId: next,
          supplierName: service.supplierName(next),
          workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
          isCurrent: () =>
            supplierId === next &&
            state.runtime === runtime &&
            state.activeOrcaProfile === profile &&
            state.activeOrcaProfile?.profile.id === profileId &&
            findPegolottiPurchasingAssistant(runtime.bots.list())?.id === bot.id &&
            isActive(),
          open: (signal) => service.openSupplierCataloguePreview(next, signal)
        })
      } catch {
        close()
      }
    },
    close
  }
}
