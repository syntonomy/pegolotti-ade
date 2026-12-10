import type { SupplierCatalogueProduct, SupplierPromotionCollection } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'
import { supplierObservationText } from './supplier-portal-observation-data'

export class ConnectorPromotionCoverageFailure extends SupplierPortalContractError {
  readonly code = 'promotion-coverage-incomplete'
  readonly expected = { coverage: 'listed' }
  readonly actual

  constructor(result: SupplierPromotionCollection, products?: readonly SupplierCatalogueProduct[]) {
    super(
      'La couverture réelle des promotions reste partielle. Inspecte les références inconnues et corrige leurs preuves avant de déclarer un relevé complet.'
    )
    const active = new Set(result.products.map(({ id }) => id))
    const regular = new Set(result.observedRegularIds ?? [])
    const unknown = products?.filter(({ id }) => !active.has(id) && !regular.has(id))
    this.actual = {
      coverage: result.coverage,
      activeCount: active.size,
      regularCount: regular.size,
      ...(products && {
        totalCount: products.length,
        unknownCount: unknown!.length,
        unknownExamples: unknown!
          .map(({ id }) => id)
          .filter(
            (id) =>
              /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id) &&
              supplierObservationText(id, 160) === id
          )
          .slice(0, 8)
      })
    }
  }
}
