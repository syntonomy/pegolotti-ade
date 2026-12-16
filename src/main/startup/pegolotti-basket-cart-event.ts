import type { PegolottiBasketCartApplication } from '../../shared/pegolotti-basket-carts'
import { postPegolottiSupplierEvent } from './pegolotti-conversation-event'

/** Tells each supplier's conversation what the order preparation just put in its cart. */
export function announcePegolottiPreparedCarts(
  profileId: string,
  planId: string,
  { confirmed }: PegolottiBasketCartApplication
): void {
  const lines = Map.groupBy(confirmed, (line) => line.supplierId)
  for (const [supplierId, filled] of lines) {
    void postPegolottiSupplierEvent(profileId, supplierId, {
      id: `prepared-cart:${planId}:${supplierId}`,
      text:
        filled.length === 1
          ? 'Préparation de commande : 1 article mis dans le panier. La commande reste à valider sur le site du fournisseur.'
          : `Préparation de commande : ${filled.length} articles mis dans le panier. La commande reste à valider sur le site du fournisseur.`
    }).catch((error: unknown) => console.warn('[pegolotti] Panier préparé non annoncé.', error))
  }
}
