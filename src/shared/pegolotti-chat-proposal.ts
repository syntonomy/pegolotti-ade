import { stockCorrectionProposalMatchesCall } from './pegolotti-stock-chat'
import { pegolottiAssistantViewMatchesCall } from './pegolotti-assistant-view'
import { purchasingAccessMatchesCall } from './pegolotti-purchasing-access'
import { catalogueProductCardMatchesCall } from './pegolotti-catalogue-search'
import { commercialContractImportMatchesCall } from './pegolotti-declared-commercial-conditions'
import {
  PEGOLOTTI_RECIPE_FILE_PICKER_TOOL,
  pegolottiRecipeFilePickerInput
} from './pegolotti-recipe-chat'
import { storeProductCardMatchesCall } from './pegolotti-store-product-card'
import type { PegolottiSupplierChatResult } from './pegolotti-supplier-chat'
import { treasuryBudgetProposalMatchesCall } from './pegolotti-treasury-budget'

export function pegolottiProposalMatchesCall(
  result: PegolottiSupplierChatResult | undefined,
  tool: string,
  input: unknown
): boolean {
  return (
    (result?.kind !== 'assistant-view' || pegolottiAssistantViewMatchesCall(result, tool, input)) &&
    (result?.kind !== 'catalogue-product' ||
      catalogueProductCardMatchesCall(result, tool, input)) &&
    (result?.kind !== 'store-product' || storeProductCardMatchesCall(result, tool, input)) &&
    (result?.kind !== 'basket-supplier-access' ||
      purchasingAccessMatchesCall(result, tool, input)) &&
    (result?.kind !== 'stock-correction-proposal' ||
      stockCorrectionProposalMatchesCall(result, tool, input)) &&
    (result?.kind !== 'treasury-budget-proposal' ||
      treasuryBudgetProposalMatchesCall(result, tool, input)) &&
    (result?.kind !== 'commercial-contract-import' ||
      commercialContractImportMatchesCall(result, tool, input)) &&
    (result?.kind !== 'recipe-file-picker' ||
      (tool === PEGOLOTTI_RECIPE_FILE_PICKER_TOOL &&
        pegolottiRecipeFilePickerInput.safeParse(input ?? {}).success))
  )
}
