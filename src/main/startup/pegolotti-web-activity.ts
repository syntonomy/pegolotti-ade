import { isPegolottiLiveSupplierId, pegolottiSupplierName } from '../../shared/pegolotti'
import type { PegolottiWebActivity } from '../../shared/pegolotti-mobile'
import { pegolottiMetroInvoiceProgressSchema } from '../../shared/pegolotti-metro-invoice-backfill'
import type { PegolottiService } from '../pegolotti'
import { readSupplierCollectionActivity } from '../pegolotti/supplier-collection-activity'
import { mainProcessState as state } from './main-process-state'
import { readPegolottiProductReviewActivity } from './pegolotti-product-review-activity'

export async function readPegolottiWebActivity(
  profileId: string,
  readService: () => PegolottiService
): Promise<PegolottiWebActivity> {
  const service = readService()
  const metro = service.metroInvoiceBackfill.read()
  if (readService() !== service) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  const batch = service.invoiceAnalysisActivity()
  const review = readPegolottiProductReviewActivity(profileId).orderCases
  const seen = new Set<string>()
  const supplierWork = (await readSupplierCollectionActivity(service, state.store)).flatMap(
    ({ supplierId, supplierName, kind, phase, progress }) => {
      const key = `${supplierId}:${kind}`
      if (
        kind === 'metro-backfill' ||
        phase === 'complete' ||
        phase === 'unavailable' ||
        seen.has(key)
      ) {
        return []
      }
      seen.add(key)
      return [{ supplierId, supplierName: supplierName.slice(0, 160), kind, phase, progress }]
    }
  )
  const promotions = service.commerce.promotions?.observations
  const promotionResults = promotions
    ? (
        await Promise.all(
          service.liveSupplierIds().map(async (supplierId) => {
            const check = await promotions.latest(supplierId)
            return check
              ? [
                  {
                    supplierId,
                    supplierName: service.supplierName(supplierId).slice(0, 160),
                    check
                  }
                ]
              : []
          })
        )
      ).flat()
    : undefined
  if (readService() !== service) {
    throw new Error('Le profil Pegolotti a changé pendant la lecture de l’activité.')
  }

  return {
    metro: metro && pegolottiMetroInvoiceProgressSchema.parse(metro),
    supplierWork,
    ...(promotionResults?.length && { promotionResults }),
    invoiceAnalysis: batch && {
      ...(isPegolottiLiveSupplierId(batch.supplierId) && { supplierId: batch.supplierId }),
      supplierName: pegolottiSupplierName(batch.supplierId, service.supplierDirectory()).slice(
        0,
        160
      ),
      completed: batch.completed,
      total: batch.total
    },
    productReview: review
      ? {
          ordersExamined: review.ordersExamined,
          ordersToCheck: review.ordersToCheck,
          ordersWaitingForCatalogue: review.ordersWaitingForCatalogue,
          discovered: review.discovered,
          concluded: review.concluded,
          incomplete: review.incomplete
        }
      : null
  }
}
