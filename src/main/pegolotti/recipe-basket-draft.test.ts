import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type {
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeArchiveIngredient
} from '../../shared/pegolotti-recipe-archive'
import { pegolottiBasketCalculation } from './basket-calculation'
import { PegolottiService } from './index'
import { confirmRecipeBasketDraft, previewRecipeBasketDraft } from './recipe-basket-draft'

const archiveBinding = 'a'.repeat(64)
const profileId = 'recipe-profile'
const target = { recipeId: 'technique', manifestDigest: 'f'.repeat(64), revision: 8 }
const accepted = {
  status: 'confirmed',
  actor: 'user',
  updatedAt: '2026-11-18T12:00:00Z',
  sources: []
} as const

function ingredient(
  id: string,
  unit: PegolottiRecipeArchiveIngredient['unit'],
  quantity: number
): PegolottiRecipeArchiveIngredient {
  return {
    id,
    needId: `need-${id}`,
    needFingerprint: id.repeat(64).slice(0, 64),
    preparationId: null,
    referenceName: id,
    unit,
    quantity,
    lossPercent: 0,
    optional: false,
    provenance: { quantity: { ...accepted, sources: [] } }
  }
}

it('appends only the needs bound in the latest recipe and confirmed in the same draft version', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-recipe-draft-'))
  const portal = vi.fn(async () => {
    throw new Error('A recipe draft must stay local.')
  })
  const service = new PegolottiService(directory, [
    {
      id: 'metro',
      name: 'METRO isolé',
      description: '',
      verifyAccount: portal,
      readDispatchOffer: portal,
      cart: { read: portal, change: portal }
    }
  ])
  const store = service.restaurantStore
  const calculation = pegolottiBasketCalculation(service)
  let active = true
  const isCurrent = () => active
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('Profil modifié.')
    }
  }
  try {
    const kept = await store.createProduct({ name: 'Farine existante', unit: 'kg' })
    const sauce = await store.createProduct({ name: 'Sauce', unit: 'l' })
    const otherSauce = await store.createProduct({ name: 'Une autre sauce', unit: 'l' })
    const trays = await store.createProduct({ name: 'Plateaux', unit: 'piece' })
    const retained = {
      productId: kept.id,
      quantity: 2,
      maximumQuantity: 3,
      acceptAlternatives: true,
      requiredReference: {
        linkId: '7df6154e-0969-4b3d-9fce-8e5096cbfca9',
        supplierId: 'metro' as const,
        supplierProductId: 'sku-initial',
        offerName: 'Farine par lot',
        unit: 'kg' as const,
        quantityPerPack: 1,
        variant: null
      }
    }
    const terms = [
      {
        supplierId: 'metro' as const,
        minimumCents: 1000,
        deliveryCents: 200,
        freeDeliveryFromCents: 3000,
        immediateDiscounts: []
      }
    ]
    await service.basketDraft.save({ needs: [retained], terms })
    const original = await calculation.readSavedDraft({ isCurrent })
    const recipe: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }> = {
      target,
      status: 'historical',
      recipeStatus: 'confirmed',
      kind: 'recipe',
      name: 'Plat',
      declaredPortions: 4,
      outputQuantity: null,
      outputUnit: 'unknown',
      updatedAt: null,
      capturedAt: '2026-11-18T12:00:00Z',
      menuItemId: null,
      generationVersion: 'recipe-v2',
      description: '',
      instructions: [],
      ingredients: [
        ingredient('flour', 'g', 200),
        ingredient('sauce', 'ml', 250),
        ingredient('trays', 'piece', 0.7)
      ],
      provenance: { portions: { ...accepted, sources: [] } },
      sources: [],
      missingSourceIds: [],
      costStatus: 'not_requested'
    }
    const request = { profileId, target, portions: 12 }
    const source = { profileId, archiveBinding, recipe, service, isCurrent }
    const read = () => previewRecipeBasketDraft(source, request)
    const bind = (
      ingredientId: string,
      productId: string,
      expectedLinkProof: string | null = null
    ) =>
      service.basketDraft.recipeNeedBindings.bind(
        archiveBinding,
        recipe,
        { profileId, target, ingredientId, productId, expectedLinkProof },
        store,
        assertCurrent
      )

    expect(await read()).toEqual({
      status: 'blocked',
      issues: [
        { ingredientId: 'flour', reason: 'missing-store-link' },
        { ingredientId: 'sauce', reason: 'missing-store-link' },
        { ingredientId: 'trays', reason: 'missing-store-link' }
      ]
    })
    await expect(bind('flour', sauce.id)).rejects.toThrow('même unité')
    await bind('flour', kept.id)
    await bind('trays', trays.id)
    const firstLink = (await bind('sauce', sauce.id)).find(
      ({ ingredientNeedId }) => ingredientNeedId === 'need-sauce'
    )
    if (!firstLink) {
      throw new Error('Le lien sauce est attendu.')
    }
    const reviewed = await read()
    if (reviewed.status !== 'preview') {
      throw new Error('Les trois besoins doivent être projetés.')
    }
    expect(reviewed.lines).toMatchObject([
      { unit: 'kg', draftQuantity: 0.6, alreadyInDraft: true, roundedUp: false },
      { unit: 'l', draftQuantity: 0.75, alreadyInDraft: false, roundedUp: false },
      {
        unit: 'piece',
        draftQuantity: 3,
        alreadyInDraft: false,
        roundedUp: true,
        exactQuantity: { numerator: '21', denominator: '10' }
      }
    ])
    const confirmation = {
      ...request,
      expectedDraftRevision: reviewed.draftRevision,
      previewDigest: reviewed.previewDigest,
      roundingAccepted: false
    }
    await expect(confirmRecipeBasketDraft(source, confirmation)).rejects.toThrow(
      'Confirme les quantités arrondies'
    )
    expect(await calculation.readSavedDraft({ isCurrent })).toEqual(original)

    await bind('sauce', otherSauce.id, firstLink.proofDigest)
    await expect(bind('sauce', sauce.id, firstLink.proofDigest)).rejects.toThrow(
      'Cette association a changé'
    )
    await expect(
      confirmRecipeBasketDraft(source, { ...confirmation, roundingAccepted: true })
    ).rejects.toThrow('Les besoins ou la préparation ont changé')
    const changed = await read()
    if (changed.status !== 'preview') {
      throw new Error('La nouvelle sauce est confirmée.')
    }
    const secondConfirmation = {
      ...confirmation,
      previewDigest: changed.previewDigest,
      roundingAccepted: true
    }
    active = false
    await expect(confirmRecipeBasketDraft(source, secondConfirmation)).rejects.toThrow(
      'profil a changé'
    )
    active = true
    expect(await calculation.readSavedDraft({ isCurrent })).toEqual(original)

    const edits = service.basketDraft.recipeEdits
    await edits.save(
      archiveBinding,
      recipe,
      { profileId, target, kind: 'portions', portions: 6, expectedRevision: 0 },
      assertCurrent
    )
    await edits.save(
      archiveBinding,
      recipe,
      {
        profileId,
        target,
        kind: 'ingredient',
        ingredientId: 'sauce',
        unit: 'ml',
        quantity: 500,
        expectedRevision: 1
      },
      assertCurrent
    )
    const revisedSource = { ...source, recipe: await edits.read(archiveBinding, recipe) }
    expect(revisedSource.recipe).toMatchObject({ editRevision: 2, declaredPortions: 6 })
    expect(recipe.declaredPortions).toBe(4)
    expect(recipe.ingredients.find(({ id }) => id === 'sauce')?.quantity).toBe(250)
    await expect(confirmRecipeBasketDraft(revisedSource, secondConfirmation)).rejects.toThrow(
      'Les besoins ou la préparation ont changé'
    )
    expect(await calculation.readSavedDraft({ isCurrent })).toEqual(original)

    const revised = await previewRecipeBasketDraft(revisedSource, request)
    if (revised.status !== 'preview') {
      throw new Error('Les quantités corrigées doivent être projetées.')
    }
    expect(revised.lines).toMatchObject([
      { unit: 'kg', draftQuantity: 0.4, alreadyInDraft: true, roundedUp: false },
      { unit: 'l', draftQuantity: 1, alreadyInDraft: false, roundedUp: false },
      { unit: 'piece', draftQuantity: 2, alreadyInDraft: false, roundedUp: true }
    ])
    const revisedConfirmation = { ...secondConfirmation, previewDigest: revised.previewDigest }
    const result = await confirmRecipeBasketDraft(revisedSource, revisedConfirmation)
    expect(result).toMatchObject({ added: 2 })
    expect(await calculation.readSavedDraft({ isCurrent })).toEqual({
      revision: result.revision,
      draft: {
        needs: [
          retained,
          { productId: otherSauce.id, quantity: 1, maximumQuantity: 1 },
          { productId: trays.id, quantity: 2, maximumQuantity: 2 }
        ],
        terms
      }
    })
    await expect(confirmRecipeBasketDraft(revisedSource, revisedConfirmation)).rejects.toThrow(
      'Les besoins ou la préparation ont changé'
    )
  } finally {
    service.stop()
    await rm(directory, { recursive: true, force: true })
  }
})
