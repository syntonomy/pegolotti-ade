import type { PegolottiTreasurySettings } from '../../shared/pegolotti-commercial-modules'
import type { PegolottiBasketNeed } from '../../shared/pegolotti-basket'
import { projectGptBasketStock, type parseGptBasketStockRows } from './gpt-basket-stock-bindings'
import type { GptDispatchData, GptDispatchSettings } from './gpt-dispatch/snapshot'

export type GptBasketModuleControls = {
  stock: ReturnType<typeof parseGptBasketStockRows> | null
  treasury: PegolottiTreasurySettings | null
  unavailable?: boolean
}

export function projectGptBasketModuleControls(
  data: GptDispatchData,
  controls: GptBasketModuleControls,
  verifyTreasury = false
): { settings: GptDispatchSettings; blockers: string[] } {
  const { stock, treasury, unavailable } = controls
  const blockers: string[] = []
  const settings: GptDispatchSettings = {}
  if (unavailable) {
    blockers.push('Stocks et trésorerie · Les réglages du magasin sont indisponibles.')
  }
  if (treasury?.availableAmount != null) {
    settings.treasury = { enabled: true, ...treasury }
  } else if (treasury || verifyTreasury) {
    blockers.push('Trésorerie · Le budget disponible et la réserve restent à confirmer.')
  }
  if (stock?.zones?.length) {
    settings.stock = projectGptBasketStock(data, stock)
  }
  return { settings, blockers }
}

export function applyGptBasketQuantityLimits(
  settings: GptDispatchSettings,
  needs: readonly PegolottiBasketNeed[]
): GptDispatchSettings {
  const { limits } = settings
  const productOverrides = needs.map(({ productId, quantity, maximumQuantity }) => {
    const override = limits?.productOverrides?.find((row) => row.productId === productId)
    const previousCap = override ? override.maxExtraPercent : limits?.maxExtraPercent
    const extra = ((maximumQuantity - quantity) / quantity) * 100
    return {
      productId,
      maxExtraPercent: previousCap == null ? extra : Math.min(previousCap, extra)
    }
  })
  return { ...settings, limits: { ...limits, productOverrides } }
}
