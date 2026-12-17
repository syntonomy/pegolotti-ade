import type {
  PegolottiBasketNeed,
  PegolottiBasketResult
} from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketDraftState } from '../../../../shared/pegolotti-basket-carts'
import {
  pegolottiBasketReferenceSelectionSchema,
  type PegolottiBasketDraftChange,
  type PegolottiBasketReferenceSelection
} from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiBasketReceiptTarget } from '../../../../shared/pegolotti-basket-receipt'
import type { BasketNeedDraft } from './PegolottiBasketNeedRow'

type BasketApi = NonNullable<Window['api']['pegolotti']>

export function presentBasketNeed(need: PegolottiBasketNeed): BasketNeedDraft {
  return {
    productId: need.productId,
    quantity: String(need.quantity),
    maximum: String(need.maximumQuantity),
    acceptAlternatives: Boolean(need.acceptAlternatives),
    packQuantity: need.packQuantity,
    requiredReference: need.requiredReference
  }
}

export function saveBasketNeed(need: BasketNeedDraft): PegolottiBasketNeed {
  return {
    productId: need.productId,
    quantity: Number(need.quantity),
    maximumQuantity: Number(need.maximum),
    acceptAlternatives: need.acceptAlternatives,
    ...(need.packQuantity !== undefined && { packQuantity: need.packQuantity }),
    ...(need.requiredReference && { requiredReference: need.requiredReference })
  }
}

export async function readBasketPlannerDraft(
  api: BasketApi,
  profileId: string,
  receiptTarget: PegolottiBasketReceiptTarget | undefined,
  request: PegolottiBasketDraftChange | PegolottiBasketReferenceSelection | undefined
) {
  const receipt = receiptTarget ? await api.basketReceipt(receiptTarget) : undefined
  const draft: PegolottiBasketDraftState = receipt
    ? { ...receipt.draft, revision: receipt.draftRevision }
    : await api.basketDraft()
  const selectedIds = new Set(draft.needs.map(({ productId }) => productId))
  if (request?.profileId === profileId) {
    selectedIds.add(request.productId)
  }
  const selected = await Promise.all(
    [...selectedIds].map((productId) => api.restaurantStore.product(productId))
  )
  const source = selected.find((record) => record?.product.id === request?.productId)
  const previous = draft.needs.find(({ productId }) => productId === request?.productId)
  const confirmedQuantity =
    request?.kind === 'basket-draft-change' &&
    request.profileId === profileId &&
    request.revision === draft.revision &&
    request.previousQuantity === previous?.quantity &&
    request.previousMaximumQuantity === previous?.maximumQuantity &&
    request.unit === source?.product.unit
      ? request
      : undefined
  const proposed =
    request?.kind === 'basket-draft-reference'
      ? pegolottiBasketReferenceSelectionSchema.safeParse(request).data
      : undefined
  const reference =
    proposed?.profileId === profileId &&
    (!proposed.dispatchRevision || (previous && proposed.dispatchRevision === draft.revision)) &&
    (previous?.packQuantity === undefined ||
      Math.abs(previous.packQuantity - proposed.reference.quantityPerPack) < 1e-9) &&
    proposed.reference.unit === source?.product.unit &&
    source?.offers.some(
      (link) =>
        link.id === proposed.reference.linkId &&
        link.kind === 'exact' &&
        link.endedAt === null &&
        link.supplierId === proposed.reference.supplierId &&
        link.supplierProductId === proposed.reference.supplierProductId &&
        link.quantityPerPack === proposed.reference.quantityPerPack &&
        !link.packagingChanged
    )
      ? proposed
      : undefined

  const needs = draft.needs.map((need) => {
    const row = presentBasketNeed(need)
    if (need.productId === confirmedQuantity?.productId) {
      return {
        ...row,
        quantity: String(confirmedQuantity.quantity),
        maximum: String(confirmedQuantity.maximumQuantity)
      }
    }
    return need.productId === reference?.productId
      ? { ...row, requiredReference: reference.reference }
      : row
  })
  if (reference && !previous) {
    needs.push({
      productId: reference.productId,
      quantity: '',
      maximum: '',
      acceptAlternatives: false,
      requiredReference: reference.reference
    })
  }
  const accepted = Boolean(confirmedQuantity || reference)
  return {
    needs,
    reference,
    receipt,
    selectedProducts: [...selectedIds].flatMap((id, index) => {
      const product = selected[index]?.product
      return product ? [{ ...product, id }] : []
    }),
    revision: draft.revision,
    accepted,
    resume: draft.cartResume,
    result: accepted
      ? null
      : receipt?.status === 'matched'
        ? receipt.receipt.result
        : (draft.cartResume?.result ?? null)
  }
}

/** What the purchasing assistant is asked when the owner wants a blocked preparation explained. */
export function basketBlockerQuestion(revision: string, result: PegolottiBasketResult | null) {
  return {
    text: 'Peux-tu m’expliquer ce qui bloque ma préparation et m’aider à le résoudre ?',
    context: [
      'Lis le brouillon enregistré avec lire_preparation_commande. Explique les points à résoudre en français et propose les actions adaptées.',
      result?.engine?.issues?.length &&
        `Diagnostic de la révision ${revision} : ${JSON.stringify(result.engine.issues.slice(0, 12))}`
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 8_000)
  }
}
