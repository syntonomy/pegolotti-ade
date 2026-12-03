import * as z from 'zod'
import {
  pegolottiBasketDraftRevisionSchema,
  pegolottiBasketNeedSchema
} from '../../shared/pegolotti-basket-draft-edit'
import { pegolottiBasketCalculation, PegolottiBasketCalculationError } from './basket-calculation'
import type { PegolottiService } from './index'

export const basketDraftArticleEdit = z.discriminatedUnion('action', [
  pegolottiBasketNeedSchema.omit({ requiredReference: true, packQuantity: true }).extend({
    action: z.literal('enregistrer'),
    revision: pegolottiBasketDraftRevisionSchema
  }),
  z.strictObject({
    action: z.literal('retirer'),
    revision: pegolottiBasketDraftRevisionSchema,
    productId: z.uuid()
  })
])

export async function editSavedBasketDraftArticle(
  service: PegolottiService,
  profileId: string,
  input: z.infer<typeof basketDraftArticleEdit>,
  authority: { isCurrent: () => boolean }
) {
  const calculation = pegolottiBasketCalculation(service)
  const current = await calculation.readSavedDraft(authority)
  const existing = current.draft.needs.find(({ productId }) => productId === input.productId)
  const { action, revision, productId } = input
  if (revision !== current.revision) {
    throw new PegolottiBasketCalculationError('Relis la préparation qui vient de changer.')
  }
  if (action === 'retirer' && !existing) {
    throw new PegolottiBasketCalculationError('Cet article a déjà été retiré.')
  }
  const next =
    action === 'enregistrer'
      ? {
          ...existing,
          productId,
          quantity: input.quantity,
          maximumQuantity: input.maximumQuantity,
          acceptAlternatives: input.acceptAlternatives ?? existing?.acceptAlternatives
        }
      : undefined
  const needs = current.draft.needs.flatMap((need) =>
    need.productId === productId ? (next ? [next] : []) : [need]
  )
  if (!existing && next) {
    needs.push(next)
  }
  const saved = await calculation.saveDraft(
    { profileId, expectedRevision: revision, needs },
    authority
  )
  return {
    article: (await service.restaurantStore.product(productId))?.product.name ?? 'Article',
    action,
    quantite: next?.quantity,
    quantiteMaximale: next?.maximumQuantity,
    revision: saved.revision
  }
}
