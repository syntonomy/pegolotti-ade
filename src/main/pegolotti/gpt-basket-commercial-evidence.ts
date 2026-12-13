import { createHash } from 'node:crypto'
import type { PegolottiCommercialSettings } from '../../shared/pegolotti-commercial-modules'
import type { PegolottiTreasuryBudgetReading } from '../../shared/pegolotti-treasury-projection'
import type { DeclaredDispatchCondition } from './declared-dispatch-pricing'
import type { DispatchOfferQuantityRule } from './dispatch-offer-quantity-rules'
import { withCommercialEvidence } from './gpt-basket-commercial-application'
import { parseGptBasketStockRows } from './gpt-basket-stock-bindings'
import { readPegolottiTreasuryBudget } from './gpt-basket-treasury'
import type { GptDispatchData } from './gpt-dispatch/engine'

type CommercialReader = {
  revision: string
  validUntil: number
  treasury: PegolottiTreasuryBudgetReading
  apply(
    data: GptDispatchData,
    asOf: string,
    quantityRules?: ReadonlyMap<string, DispatchOfferQuantityRule>
  ): ReturnType<typeof withCommercialEvidence>
}

export async function loadPegolottiDispatchCommercialEvidence({
  moduleSettings,
  declaredConditions = [],
  declaredValidUntil = Infinity,
  verifyTreasury = false
}: {
  moduleSettings: Promise<PegolottiCommercialSettings>
  declaredConditions?: readonly DeclaredDispatchCondition[]
  declaredValidUntil?: number
  verifyTreasury?: boolean
}): Promise<CommercialReader> {
  const settings = await moduleSettings.catch(() => null)
  const declared = new Map(declaredConditions.map((condition) => [condition.supplierId, condition]))
  const unavailable = !settings || settings.status === 'unavailable'
  const stock = settings?.stock ?? null
  const treasury = readPegolottiTreasuryBudget(
    settings?.treasury ?? null,
    settings?.treasury ? 'declared' : undefined,
    unavailable
  )
  const controls = {
    stock: stock ? parseGptBasketStockRows(stock.settings) : null,
    treasury: settings?.treasury?.settings ?? null,
    unavailable
  }
  const revision = createHash('sha256')
    .update(
      JSON.stringify({
        stock,
        treasury,
        unavailable,
        declaredConditions: [...declared].sort(([a], [b]) => a.localeCompare(b)),
        declaredValidUntil
      })
    )
    .digest('hex')
  return {
    revision,
    validUntil: declaredValidUntil,
    treasury,
    apply: (data, asOf, quantityRules) =>
      withCommercialEvidence(data, asOf, declared, controls, verifyTreasury, quantityRules)
  }
}
