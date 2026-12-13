import { expect, it } from 'vitest'
import type {
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeArchiveIngredient
} from '../../shared/pegolotti-recipe-archive'
import SyncDatabase from '../sqlite/sync-database'
import { type GptRecipeNeedBinding, previewGptRecipeNeeds } from './gpt-recipe-need-preview'
import { recipePurchaseCost } from './recipe-purchase-cost'
import { initializeRestaurantRecipeEdits, RestaurantRecipeEdits } from './restaurant-recipe-edits'

const profileId = 'recipe-fixture-profile'
const target = { manifestDigest: 'a'.repeat(64), revision: 7, recipeId: 'recipe-tourte' }
const documented = {
  status: 'confirmed',
  updatedAt: '2026-11-19T12:00:00.000Z',
  sources: [],
  actor: 'user'
} as const
const flour: PegolottiRecipeArchiveIngredient = {
  id: 'line-flour',
  needId: 'need-flour',
  preparationId: null,
  referenceName: 'Farine test',
  quantity: 200,
  unit: 'g',
  lossPercent: 0,
  optional: false,
  provenance: { quantity: { ...documented, sources: [] } }
}

const recipe: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }> = {
  target,
  status: 'historical',
  recipeStatus: 'confirmed',
  kind: 'recipe',
  name: 'Tourte test',
  declaredPortions: 4,
  outputQuantity: null,
  outputUnit: 'unknown',
  updatedAt: '2026-11-19T12:00:00.000Z',
  capturedAt: '2026-11-19T13:00:00.000Z',
  menuItemId: null,
  generationVersion: 'recipe-v2',
  description: '',
  instructions: [],
  ingredients: [flour],
  provenance: { portions: { ...documented, sources: [] } },
  sources: [],
  missingSourceIds: [],
  costStatus: 'not_requested'
}

const binding: GptRecipeNeedBinding = {
  ingredientNeedId: 'need-flour',
  productId: '11111111-1111-4111-8111-111111111111',
  productName: 'Farine du magasin test',
  unit: 'kg',
  proofDigest: 'b'.repeat(64)
}
const context = { profileId, recipe, bindings: [binding] }
const request = { profileId, target, portions: 8 }

it('only confirms a local draft once the required portions and ingredients are documented', () => {
  const db = new SyncDatabase(':memory:')
  try {
    initializeRestaurantRecipeEdits(db)
    const edits = new RestaurantRecipeEdits((work) => work(db))
    const draft = {
      ...recipe,
      recipeStatus: 'draft' as const,
      declaredPortions: null,
      ingredients: [{ ...flour, quantity: null, unit: 'unknown' as const }]
    }
    const scope = { profileId, target }
    expect(() =>
      edits.save('archive', draft, { ...scope, kind: 'confirm', expectedRevision: 0 }, () => {})
    ).toThrow('ne permettent pas sa confirmation')
    edits.save(
      'archive',
      draft,
      { ...scope, kind: 'portions', portions: 4, expectedRevision: 0 },
      () => {}
    )
    edits.save(
      'archive',
      draft,
      {
        ...scope,
        kind: 'ingredient',
        ingredientId: flour.id,
        unit: 'g',
        quantity: 500,
        expectedRevision: 1
      },
      () => {}
    )
    expect(() =>
      edits.save('archive', draft, { ...scope, kind: 'confirm', expectedRevision: 1 }, () => {})
    ).toThrow('La fiche a changé')
    expect(
      edits.save('archive', draft, { ...scope, kind: 'confirm', expectedRevision: 2 }, () => {})
    ).toMatchObject({
      recipeStatus: 'confirmed',
      editRevision: 3,
      localConfirmationAt: expect.any(String)
    })
    expect(
      previewGptRecipeNeeds({ ...context, recipe: edits.read('archive', draft) }, request)
    ).toMatchObject({ status: 'preview', lines: [{ draftQuantity: 1 }] })
    expect(edits.read('other-archive', draft).recipeStatus).toBe('draft')
    expect(
      edits.save(
        'archive',
        draft,
        { ...scope, kind: 'portions', portions: 6, expectedRevision: 3 },
        () => {}
      )
    ).toMatchObject({ recipeStatus: 'draft', editRevision: 4, declaredPortions: 6 })
  } finally {
    db.close()
  }
})

it('uses the confirmed local recipe revision for needs and costs after an original quantity was missing', () => {
  const db = new SyncDatabase(':memory:')
  try {
    initializeRestaurantRecipeEdits(db)
    const edits = new RestaurantRecipeEdits((work) => work(db))
    const original = {
      ...recipe,
      ingredients: [{ ...flour, quantity: null, unit: 'unknown' as const }]
    }
    const edit = { profileId, target, expectedRevision: 0 }
    edits.save(
      'archive',
      original,
      {
        ...edit,
        kind: 'ingredient',
        ingredientId: flour.id,
        unit: 'g',
        quantity: 1_000
      },
      () => {}
    )
    expect(() =>
      edits.save('archive', original, { ...edit, kind: 'portions', portions: 2 }, () => {})
    ).toThrow('La fiche a changé')
    edits.save(
      'archive',
      original,
      { ...edit, expectedRevision: 1, kind: 'portions', portions: 2 },
      () => {}
    )
    const current = edits.read('archive', original)
    expect(current.ingredients[0]?.provenance.quantity.actor).toBe('user')
    expect(edits.read('separate-archive', original)).toEqual(original)
    expect(original.ingredients[0]?.quantity).toBeNull()
    const needs = previewGptRecipeNeeds({ ...context, recipe: current }, request)
    expect(needs).toMatchObject({ status: 'preview', lines: [{ draftQuantity: 4 }] })
    const statistics = {
      purchases: 1,
      purchasesWithoutLines: 0,
      matchedLines: 1,
      unmatchedLines: 0,
      undatedPurchases: 0,
      creditsExcluded: 0,
      mergedOrdersExcluded: 0,
      invoicesToReview: 0,
      products: [
        {
          product: {
            id: binding.productId,
            name: binding.productName,
            unit: 'kg' as const,
            createdAt: ''
          },
          purchases: 1,
          quantity: 5,
          amountHtCents: 1500,
          quantityUnknown: 0,
          amountHtUnknown: 0,
          evidence: []
        }
      ]
    }
    expect(recipePurchaseCost(needs, () => statistics)).toEqual({
      status: 'estimate',
      portions: 8,
      amountHtCents: 1200,
      portionHtCents: 150,
      missingProducts: []
    })
    expect(recipePurchaseCost(needs, () => ({ ...statistics, products: [] }))).toEqual({
      status: 'estimate',
      portions: 8,
      amountHtCents: null,
      portionHtCents: null,
      missingProducts: [binding.productName]
    })
  } finally {
    db.close()
  }
})

it('scales the documented portions into a single exact, verified store need', () => {
  expect(previewGptRecipeNeeds(context, request)).toEqual({
    status: 'preview',
    recipe: request,
    requiresRoundingReview: false,
    lines: [
      {
        productId: '11111111-1111-4111-8111-111111111111',
        productName: 'Farine du magasin test',
        unit: 'kg',
        ingredientIds: ['line-flour'],
        bindingProofs: ['b'.repeat(64)],
        exactQuantity: { numerator: '2', denominator: '5' },
        draftQuantity: 0.4,
        roundedUp: false
      }
    ]
  })
})

it('preserves the exact loss-adjusted quantity and makes draft rounding explicit', () => {
  const ingredients = [
    {
      ...flour,
      lossPercent: 5,
      provenance: {
        ...flour.provenance,
        lossPercent: { ...documented, sources: [] }
      }
    }
  ]
  expect(
    previewGptRecipeNeeds({ ...context, recipe: { ...recipe, ingredients } }, request)
  ).toMatchObject({
    status: 'preview',
    requiresRoundingReview: true,
    lines: [
      {
        exactQuantity: { numerator: '8', denominator: '19' },
        draftQuantity: 0.422,
        roundedUp: true
      }
    ]
  })
})

it('leaves optional, proposed, sub-preparation and incompatible quantities for review', () => {
  const ingredients: PegolottiRecipeArchiveIngredient[] = [
    { ...flour, id: 'optional-flour', optional: true },
    {
      ...flour,
      id: 'proposed-flour',
      quantitySuggestion: { basis: 'estimated', reason: 'À vérifier' }
    },
    { ...flour, id: 'sauce', needId: null, preparationId: 'prep-sauce' },
    { ...flour, id: 'volume', unit: 'ml' }
  ]
  expect(
    previewGptRecipeNeeds({ ...context, recipe: { ...recipe, ingredients } }, request)
  ).toEqual({
    status: 'blocked',
    issues: [
      { ingredientId: 'optional-flour', reason: 'optional-ingredient' },
      { ingredientId: 'proposed-flour', reason: 'unconfirmed-quantity' },
      { ingredientId: 'sauce', reason: 'sub-preparation-unsupported' },
      { ingredientId: 'volume', reason: 'unit-conversion-unsupported' }
    ]
  })
})

it('refuses another profile, modified revision or ambiguous store identity', () => {
  expect(
    previewGptRecipeNeeds(context, { ...request, profileId: 'foreign-fixture-profile' })
  ).toEqual({
    status: 'blocked',
    issues: [{ ingredientId: null, reason: 'wrong-target' }]
  })
  expect(
    previewGptRecipeNeeds(context, { ...request, target: { ...target, revision: 8 } })
  ).toEqual({
    status: 'blocked',
    issues: [{ ingredientId: null, reason: 'wrong-target' }]
  })
  const second = { ...binding, productId: '22222222-2222-4222-8222-222222222222' }
  expect(previewGptRecipeNeeds({ ...context, bindings: [binding, second] }, request)).toEqual({
    status: 'blocked',
    issues: [{ ingredientId: 'line-flour', reason: 'ambiguous-store-link' }]
  })
})
