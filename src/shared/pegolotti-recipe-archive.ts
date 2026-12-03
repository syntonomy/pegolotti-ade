import * as z from 'zod'
import {
  pegolottiRecipeImportId,
  type PegolottiRecipeImportInput,
  type PegolottiRecipeImportSource
} from './pegolotti-recipe-import'
import type { Bot } from './bot-types'
import type { PegolottiStoreUnit } from './pegolotti-restaurant-store'

export type PegolottiRecipeArchiveVersion = { manifestDigest: string; revision: number }

export type PegolottiRecipeArchiveCursor = PegolottiRecipeArchiveVersion & {
  section: 'recipes'
  offset: number
}

export type PegolottiRecipeArchiveTarget = PegolottiRecipeArchiveVersion & { recipeId: string }

export const pegolottiRecipeArchiveTargetSchema = z.strictObject({
  manifestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.int().nonnegative(),
  recipeId: z
    .string()
    .min(1)
    .max(160)
    .regex(/^[a-zA-Z0-9_.:-]+$/)
})

export const pegolottiRecipePortionsSchema = z.number().positive().max(100_000)

export const pegolottiRecipeDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(240),
  portions: pegolottiRecipePortionsSchema.nullable(),
  ingredients: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(240),
        quantity: z.number().positive().max(1_000_000).nullable(),
        unit: z.enum(['kg', 'g', 'l', 'ml', 'piece', 'unknown'])
      })
    )
    .min(1)
    .max(300),
  instructions: z.array(z.string().trim().min(1).max(2_000)).max(100)
})

export const pegolottiCreateRecipeSchema = pegolottiRecipeDraftSchema.extend({
  profileId: z.string().min(1).max(128),
  commandId: z.uuid(),
  importId: pegolottiRecipeImportId.optional()
})

export type PegolottiCreateRecipe = z.infer<typeof pegolottiCreateRecipeSchema>
export type PegolottiRecipeDraft = z.infer<typeof pegolottiRecipeDraftSchema>

export type PegolottiRecipeArchiveUnavailable = {
  status: 'unavailable'
  reason: 'profile-changed' | 'read-failed' | 'target-unavailable'
}

type Page = {
  status: 'historical'
  capturedAt: string
  total: number
  next: PegolottiRecipeArchiveCursor | null
}

export type PegolottiRecipeArchiveUnit = 'kg' | 'g' | 'l' | 'ml' | 'piece' | 'unknown'

export function pegolottiRecipeStoreUnit(
  unit: PegolottiRecipeArchiveUnit
): PegolottiStoreUnit | null {
  switch (unit) {
    case 'g':
      return 'kg'
    case 'ml':
      return 'l'
    case 'unknown':
      return null
    case 'kg':
    case 'l':
    case 'piece':
      return unit
  }
}

export type PegolottiRecipeArchiveSummary = {
  origin?: 'local'
  target: PegolottiRecipeArchiveTarget
  name: string
  kind: 'recipe' | 'preparation'
  status: 'draft' | 'confirmed'
  declaredPortions: number | null
  outputQuantity: number | null
  outputUnit: PegolottiRecipeArchiveUnit
  updatedAt: string | null
}

export type PegolottiRecipeArchiveProvenance = Record<
  string,
  {
    status: 'observed' | 'proposed' | 'confirmed' | 'calculated'
    sources: {
      sourceId: string
      quote?: string
      page?: number
      region?: { x: number; y: number; width: number; height: number }
    }[]
    updatedAt: string
    actor?: 'user' | 'openai' | 'jev' | 'system'
  }
>

export type PegolottiRecipeArchiveIngredient = {
  id: string
  needId: string | null
  needFingerprint?: string
  preparationId: string | null
  referenceName: string | null
  quantity: number | null
  unit: PegolottiRecipeArchiveUnit
  lossPercent: number
  optional: boolean
  quantitySuggestion?: { basis: 'observed' | 'estimated' | 'unknown'; reason: string }
  provenance: PegolottiRecipeArchiveProvenance
}

export type PegolottiRecipeArchiveSource = {
  id: string
  name: string
  kind: 'menu' | 'invoice' | 'manual'
  createdAt: string
  sourceRef?: { moduleId: 'invoices'; id: string; revision: string; sourceRevision: number }
  hasAttachmentReference: boolean
  localImport?: { format: 'pdf' | 'png'; pages: number }
  importOrigin?: {
    method: 'chatgpt_file' | 'chatgpt_browser'
    platform: 'uber_eats' | 'deliveroo' | 'restaurant' | 'other'
    priceChannel: 'delivery' | 'restaurant' | 'unspecified'
    coverage: 'complete' | 'partial' | 'unknown'
    capturedAt?: string
    missingSections?: string[]
  }
}

export type PegolottiRecipeArchiveDetail =
  | (Omit<PegolottiRecipeArchiveSummary, 'status'> & {
      status: 'historical'
      recipeStatus: 'draft' | 'confirmed'
      capturedAt: string
      menuItemId: string | null
      generationVersion: 'recipe-v2' | null
      description: string
      instructions: string[]
      ingredients: PegolottiRecipeArchiveIngredient[]
      provenance: PegolottiRecipeArchiveProvenance
      sources: PegolottiRecipeArchiveSource[]
      missingSourceIds: string[]
      costStatus: 'not_requested'
      storeLinks?: PegolottiRecipeStoreLink[]
      editRevision?: number
      localConfirmationAt?: string
      confirmationIssues?: PegolottiRecipePreparationIssue[]
    })
  | PegolottiRecipeArchiveUnavailable

export type PegolottiRecipeArchivePage<T> =
  | (Page & { items: T[] })
  | PegolottiRecipeArchiveUnavailable

export type PegolottiRecipeArchivePageRequest = {
  profileId: string
  limit: number
  cursor?: PegolottiRecipeArchiveCursor
}

export const pegolottiRecipePageInput = z.strictObject({
  limit: z.int().min(1).max(50),
  cursor: z
    .strictObject({
      manifestDigest: pegolottiRecipeArchiveTargetSchema.shape.manifestDigest,
      revision: pegolottiRecipeArchiveTargetSchema.shape.revision,
      section: z.literal('recipes'),
      offset: z.int().min(1)
    })
    .optional()
})

export type PegolottiRecipeStoreLink = {
  ingredientNeedId: string
  productId: string
  productName: string
  unit: PegolottiStoreUnit
  proofDigest: string
}

export type PegolottiRecipeStoreLinkRequest = {
  profileId: string
  target: PegolottiRecipeArchiveTarget
  ingredientId: string
  productId: string
  expectedLinkProof: string | null
}

export type PegolottiRecipePreparationRequest = {
  profileId: string
  target: PegolottiRecipeArchiveTarget
  portions: number
}

export type PegolottiRecipeEdit = {
  profileId: string
  target: PegolottiRecipeArchiveTarget
  expectedRevision: number
} & (
  | { kind: 'confirm' }
  | { kind: 'portions'; portions: number }
  | {
      kind: 'ingredient'
      ingredientId: string
      quantity: number
      unit: Exclude<PegolottiRecipeArchiveUnit, 'unknown'>
    }
)

export type PegolottiRecipePreparationIssue = {
  ingredientId: string | null
  reason:
    | 'wrong-target'
    | 'invalid-portions'
    | 'unconfirmed-recipe'
    | 'missing-ingredients'
    | 'optional-ingredient'
    | 'sub-preparation-unsupported'
    | 'unconfirmed-quantity'
    | 'unconfirmed-loss'
    | 'missing-store-link'
    | 'ambiguous-store-link'
    | 'unit-conversion-unsupported'
    | 'quantity-outside-draft'
    | 'draft-capacity'
}

export type PegolottiRecipePreparationLine = {
  productId: string
  productName: string
  unit: PegolottiStoreUnit
  ingredientIds: string[]
  bindingProofs: string[]
  exactQuantity: { numerator: string; denominator: string }
  draftQuantity: number
  roundedUp: boolean
}

export type PegolottiRecipeNeedsPreview =
  | { status: 'blocked'; issues: PegolottiRecipePreparationIssue[] }
  | {
      status: 'preview'
      recipe: PegolottiRecipePreparationRequest
      lines: PegolottiRecipePreparationLine[]
      requiresRoundingReview: boolean
    }

export type PegolottiRecipeDraftPreview =
  | Extract<PegolottiRecipeNeedsPreview, { status: 'blocked' }>
  | (Omit<Extract<PegolottiRecipeNeedsPreview, { status: 'preview' }>, 'lines'> & {
      lines: (PegolottiRecipePreparationLine & {
        alreadyInDraft: boolean
        existingQuantity?: number
      })[]
      draftRevision: string
      previewDigest: string
    })
  | PegolottiRecipeArchiveUnavailable

export type PegolottiRecipeDraftConfirmation = PegolottiRecipePreparationRequest & {
  expectedDraftRevision: string
  previewDigest: string
  roundingAccepted: boolean
}

export type PegolottiRecipeCost =
  | Extract<PegolottiRecipeNeedsPreview, { status: 'blocked' }>
  | {
      status: 'estimate'
      portions: number
      amountHtCents: number | null
      portionHtCents: number | null
      missingProducts: string[]
    }
  | PegolottiRecipeArchiveUnavailable

export type PegolottiRecipeArchiveApi = {
  prepareAssistant(): Promise<Bot>
  create(input: PegolottiCreateRecipe): Promise<PegolottiRecipeArchiveDetail>
  stageImport?(
    input: PegolottiRecipeImportInput
  ): Promise<PegolottiRecipeImportSource | PegolottiRecipeArchiveUnavailable>
  recipes(
    input: PegolottiRecipeArchivePageRequest
  ): Promise<PegolottiRecipeArchivePage<PegolottiRecipeArchiveSummary>>
  detail(
    input: PegolottiRecipeArchiveTarget & { profileId: string }
  ): Promise<PegolottiRecipeArchiveDetail>
  bindIngredient(input: PegolottiRecipeStoreLinkRequest): Promise<PegolottiRecipeStoreLink[]>
  saveEdit(input: PegolottiRecipeEdit): Promise<PegolottiRecipeArchiveDetail>
  estimateCost(input: PegolottiRecipePreparationRequest): Promise<PegolottiRecipeCost>
  previewNeeds(input: PegolottiRecipePreparationRequest): Promise<PegolottiRecipeDraftPreview>
  confirmNeeds(
    input: PegolottiRecipeDraftConfirmation
  ): Promise<{ added: number; revision: string }>
}
