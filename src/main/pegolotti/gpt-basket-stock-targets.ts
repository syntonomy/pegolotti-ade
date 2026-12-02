import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketStockTarget } from '../../shared/pegolotti-basket'
import type { GptDispatchResult } from './gpt-dispatch/result'
import type { PegolottiDispatchSnapshot } from './gpt-dispatch/snapshot'

export function projectBasketStockTargets(
  snapshot: PegolottiDispatchSnapshot,
  result: GptDispatchResult,
  liveSuppliers: ReadonlyMap<string, PegolottiLiveSupplierId>
): PegolottiBasketStockTarget[] {
  if (!snapshot.settings.stock?.enabled) {
    return []
  }
  const zones = new Map(snapshot.settings.stock.zones?.map((zone) => [zone.id, zone]))
  const offers = new Map(snapshot.data.scenario.offers.map((offer) => [offer.id, offer]))
  const targets = new Map<string, PegolottiBasketStockTarget>()
  function addZone(zoneId: string) {
    const zone = zones.get(zoneId)
    if (zone) {
      targets.set(`zone:${zoneId}`, { kind: 'zone', zoneId, name: zone.name || zoneId })
    }
  }
  function addPackage(offerId: string, zoneId?: string) {
    const offer = offers.get(offerId)
    const supplierId = offer && liveSuppliers.get(offer.supplierId)
    if (supplierId && offer?.supplierProductId) {
      const { supplierProductId, name } = offer
      targets.set(JSON.stringify([supplierId, supplierProductId, zoneId]), {
        kind: 'package',
        supplierId,
        supplierProductId,
        zoneId,
        name
      })
    }
  }
  if (result.selected) {
    for (const { offerId, zoneId } of result.selected.stockAssignments ?? []) {
      addPackage(offerId, zoneId)
    }
  } else {
    for (const candidate of result.candidates) {
      for (const { code, offerId, zoneId } of candidate.issues) {
        if (
          !code.startsWith('stock_') &&
          !code.startsWith('missing_stock_') &&
          code !== 'unknown_stock_zone'
        ) {
          continue
        }
        if (offerId) {
          addPackage(offerId, zoneId)
        } else if (zoneId) {
          addZone(zoneId)
        } else if (code === 'missing_stock_capacity') {
          for (const usage of candidate.stockUsage ?? []) {
            const zone = zones.get(usage.zoneId)
            if (zone && (zone.capacity === null || zone.occupied === null)) {
              addZone(zone.id)
            }
          }
        }
      }
    }
  }
  return [...targets.values()]
}
