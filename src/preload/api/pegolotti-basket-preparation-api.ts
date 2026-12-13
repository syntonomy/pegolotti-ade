import type { PegolottiBasketInput, PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type { PegolottiBasketCalculationScope } from '../../shared/pegolotti-basket-preferences'
import type {
  PegolottiBasketCartActivityUpdate,
  PegolottiBasketCartApplication,
  PegolottiBasketCartConfirmation,
  PegolottiBasketCartReview,
  PegolottiBasketCartReviewRequest,
  PegolottiBasketDraftState
} from '../../shared/pegolotti-basket-carts'
import type { PegolottiBasketDraftSave } from '../../shared/pegolotti-basket-draft-edit'
import type {
  PegolottiBasketReceiptTarget,
  PegolottiBasketReceiptView
} from '../../shared/pegolotti-basket-receipt'

export type PegolottiBasketPreparationApi = {
  basketDraft(): Promise<PegolottiBasketDraftState>
  saveBasketDraft(
    input: PegolottiBasketDraftSave
  ): Promise<{ draft: PegolottiBasketInput; revision: string }>
  onBasketDraftChange(listener: (profileId: string) => void): () => void
  basketReceipt(target: PegolottiBasketReceiptTarget): Promise<PegolottiBasketReceiptView>
  calculateBasket(
    input: PegolottiBasketInput,
    scope?: PegolottiBasketCalculationScope
  ): Promise<PegolottiBasketResult>
  previewBasketCarts(scope: PegolottiBasketCartReviewRequest): Promise<PegolottiBasketCartReview>
  applyBasketCarts(scope: PegolottiBasketCartConfirmation): Promise<PegolottiBasketCartApplication>
  basketCartActivity(): Promise<PegolottiBasketCartActivityUpdate>
  onBasketCartActivity(callback: (update: PegolottiBasketCartActivityUpdate) => void): () => void
}
