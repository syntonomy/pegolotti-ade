import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { readPegolottiSupplierChatResult } from '../../shared/pegolotti-supplier-chat'
import { consultSupplierOrders } from '../bots/pegolotti-supplier-readings'
import type { PegolottiService } from '../pegolotti'
import { postPegolottiSupplierEvent } from './pegolotti-conversation-event'

// Orders already recorded when the app started are history, not news.
const known = new Map<string, Set<string>>()

/** Posts the orders recorded since the last look in the supplier's conversation. */
export async function postPegolottiNewOrders(
  profileId: string,
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId
): Promise<void> {
  const result = await consultSupplierOrders(service, supplierId, undefined, { limite: 20 })
  if (!('commandes' in result)) {
    return
  }
  const key = `${profileId}:${supplierId}`
  const seen = known.get(key)
  known.set(key, new Set(result.commandes.map((order) => order.id)))
  const orders = seen ? result.commandes.filter((order) => !seen.has(order.id)) : []
  const [latest] = orders
  if (!latest) {
    return
  }
  await postPegolottiSupplierEvent(profileId, supplierId, {
    id: `new-orders:${supplierId}:${latest.id}`,
    text:
      orders.length === 1
        ? `Nouvelle commande relevée : ${latest.reference}`
        : `${orders.length} nouvelles commandes relevées`,
    card: readPegolottiSupplierChatResult({
      kind: 'orders',
      supplierId,
      supplierName: result.fournisseur,
      profileId,
      total: orders.length,
      orders
    })
  })
}
