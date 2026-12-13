import { loadPegolottiDispatchCommercialEvidence } from './gpt-basket-commercial-evidence'
import type { PegolottiService } from './index'
import {
  portalObservedDispatchCondition,
  withOwnerMinimumScope
} from './portal-observed-dispatch-conditions'
import { pegolottiSupplierMinimumScope } from '../../shared/pegolotti-basket-preferences'

// Portal terms carry no owner revision date; a fixed one keeps the commercial revision stable.
const portalObservedTermsDate = new Date(0).toISOString()

export async function readPegolottiProfileCommercialEvidence(
  service: PegolottiService,
  now = new Date()
) {
  const declarations = service.declaredCommercialConditions
    ? await Promise.all(
        service
          .liveSupplierIds()
          .map((supplierId) => service.declaredCommercialConditions.dispatchFor(supplierId, now))
      )
    : []
  const readSettings = service.commercialModules.readSettings()
  const prepareAccess = service.prepareCommercialAccess
  const settings = prepareAccess ? await readSettings.catch(() => null) : null
  const treasury = settings?.treasury?.settings
  const hasBudget =
    treasury != null && (treasury.availableAmount != null || treasury.reserveAmount > 0)
  const [stocksAccess, treasuryAccess] = await Promise.all([
    settings?.stock?.settings.zones?.length ? prepareAccess?.('stocks') : undefined,
    treasury ? prepareAccess?.('treasury') : undefined
  ])
  const moduleBlockers = (): string[] => [
    ...(stocksAccess?.() === false
      ? ['Stocks · Réactive cette extension pour appliquer les capacités de stockage enregistrées.']
      : []),
    ...(hasBudget && treasuryAccess?.() === false
      ? [
          'Trésorerie · Réactive cette extension pour appliquer le budget ou la réserve enregistrés.'
        ]
      : [])
  ]
  // Example conditions are fictitious: a real calculation never prices with them.
  const declared = declarations.flatMap(({ condition }) =>
    condition && !condition.example ? [condition] : []
  )
  // Without the owner's own terms, the connector's portal reading prices the supplier.
  const observedSuppliers = (
    service.declaredCommercialConditions ? service.liveSupplierIds() : []
  ).filter((supplierId) => !declared.some((condition) => condition.supplierId === supplierId))
  const preferences = observedSuppliers.length ? await service.basketDraft.readPreferences() : null
  const observed = observedSuppliers.map((supplierId) =>
    portalObservedDispatchCondition(
      supplierId,
      withOwnerMinimumScope(
        service.commerce.portalOrderTerms(supplierId),
        preferences ? pegolottiSupplierMinimumScope(preferences, supplierId) : 'order'
      ),
      portalObservedTermsDate
    )
  )
  const commercial = await loadPegolottiDispatchCommercialEvidence({
    declaredConditions: [...declared, ...observed],
    declaredValidUntil: Math.min(...declarations.map(({ validUntil }) => validUntil)),
    moduleSettings:
      !hasBudget && treasuryAccess?.() === false
        ? readSettings.then((value) => ({ ...value, treasury: null, treasuryOrigin: undefined }))
        : readSettings
  })
  return {
    ...commercial,
    revision: moduleBlockers().length
      ? `inactive-modules:${commercial.revision}`
      : commercial.revision,
    moduleBlockers,
    apply(...args: Parameters<typeof commercial.apply>) {
      const result = commercial.apply(...args)
      return { ...result, blockers: [...result.blockers, ...moduleBlockers()] }
    }
  }
}
