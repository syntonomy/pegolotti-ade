import { isPegolottiLiveSupplierId, type PegolottiSupplierId } from '../../shared/pegolotti'
import type { PegolottiService } from '../pegolotti'
import { postPegolottiNewOrders } from './pegolotti-order-news-event'
import { postPegolottiPriceChanges } from './pegolotti-price-change-event'

/** After a supplier changed: announces its new price movements and orders, never failing the change itself. */
export function announcePegolottiSupplierNews(
  profileId: string,
  supplierId: PegolottiSupplierId,
  service: PegolottiService | undefined
): void {
  if (!service || !isPegolottiLiveSupplierId(supplierId)) {
    return
  }
  for (const post of [postPegolottiPriceChanges, postPegolottiNewOrders]) {
    void post(profileId, service, supplierId).catch((error: unknown) =>
      console.warn('[pegolotti] Nouveauté fournisseur non annoncée.', error)
    )
  }
}
