import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import { readPegolottiSupplierChatResult } from '../../shared/pegolotti-supplier-chat'
import type { PegolottiService } from '../pegolotti'
import { postPegolottiSupplierEvent } from './pegolotti-conversation-event'

// A supplier changes many times a day; the same movements are announced once per run of the app.
const announced = new Map<string, string>()

/** After a supplier changed: announces its new price movements, never failing the change itself. */
export function announcePegolottiPriceChanges(
  profileId: string,
  supplierId: PegolottiSupplierId,
  service: PegolottiService | undefined
): void {
  if (service && isPegolottiLiveSupplierId(supplierId)) {
    void postPegolottiPriceChanges(profileId, service, supplierId).catch((error: unknown) =>
      console.warn('[pegolotti] Variation de prix non annoncée.', error)
    )
  }
}

/** Posts the last day's price movements of a supplier's shop in that supplier's conversation. */
async function postPegolottiPriceChanges(
  profileId: string,
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId
): Promise<void> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const movements = (await service.prices.movements(7, 'portal')).filter(
    (price) => price.supplierId === supplierId && price.observedAt >= since
  )
  const [latest] = movements
  if (!latest) {
    return
  }
  const id = `price-change:${supplierId}:${latest.observedAt}`
  const key = `${profileId}:${supplierId}`
  if (announced.get(key) === `${id}:${movements.length}`) {
    return
  }
  announced.set(key, `${id}:${movements.length}`)
  const supplierName = service.supplierDirectory().find((entry) => entry.id === supplierId)?.name
  await postPegolottiSupplierEvent(profileId, supplierId, {
    id,
    text:
      movements.length === 1
        ? `Un prix a changé : ${latest.name}`
        : `${movements.length} prix ont changé ces dernières 24 heures`,
    card: readPegolottiSupplierChatResult({
      kind: 'prices',
      supplierId,
      total: movements.length,
      prices: movements.slice(0, 30),
      ...(supplierName && { supplierName })
    })
  })
}
