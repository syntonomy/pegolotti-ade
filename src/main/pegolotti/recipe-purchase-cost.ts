import type { PegolottiPurchaseStatistics } from '../../shared/pegolotti-purchase-statistics'
import type {
  PegolottiRecipeCost,
  PegolottiRecipeNeedsPreview,
  PegolottiRecipePreparationRequest
} from '../../shared/pegolotti-recipe-archive'
import { previewGptRecipeNeeds } from './gpt-recipe-need-preview'
import type { PegolottiService } from './index'
import type { HistoricalRecipe } from './recipe-profile-archive'

export async function recipeProfilePurchaseCost(
  service: PegolottiService,
  binding: string,
  recipe: HistoricalRecipe,
  request: PegolottiRecipePreparationRequest
): Promise<PegolottiRecipeCost> {
  const statistics = await service.restaurantStore.purchaseStatistics('90')
  return recipePurchaseCost(
    previewGptRecipeNeeds(
      {
        profileId: request.profileId,
        recipe,
        bindings: await service.basketDraft.recipeNeedBindings.read(binding, recipe)
      },
      request
    ),
    () => statistics
  )
}

export function recipePurchaseCost(
  needs: PegolottiRecipeNeedsPreview,
  statistics: () => PegolottiPurchaseStatistics
): PegolottiRecipeCost {
  if (needs.status === 'blocked') {
    return needs
  }
  const bought = new Map(statistics().products.map((row) => [row.product.id, row]))
  const missingProducts: string[] = []
  let estimate = 0
  for (const { productId, productName, exactQuantity, unit } of needs.lines) {
    const row = bought.get(productId)
    if (
      !row ||
      row.product.unit !== unit ||
      row.quantityUnknown ||
      row.amountHtUnknown ||
      row.quantity === null ||
      row.quantity <= 0 ||
      row.amountHtCents === null
    ) {
      missingProducts.push(productName)
      continue
    }
    const used = Number(exactQuantity.numerator) / Number(exactQuantity.denominator)
    estimate += (row.amountHtCents / row.quantity) * used
  }
  const portions = needs.recipe.portions
  const total = Math.round(estimate)
  const perPortion = Math.round(estimate / portions)
  const complete =
    missingProducts.length === 0 && Number.isSafeInteger(total) && Number.isSafeInteger(perPortion)
  return {
    status: 'estimate',
    portions,
    amountHtCents: complete ? total : null,
    portionHtCents: complete ? perPortion : null,
    missingProducts
  }
}
