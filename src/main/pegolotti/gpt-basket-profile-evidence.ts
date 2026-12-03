import { loadPegolottiDispatchCommercialEvidence } from './gpt-basket-commercial-evidence'
import type { PegolottiService } from './index'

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
  const commercial = await loadPegolottiDispatchCommercialEvidence({
    declaredConditions: declarations.flatMap(({ condition }) => (condition ? [condition] : [])),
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
