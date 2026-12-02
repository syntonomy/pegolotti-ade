import { pegolottiBasketNeedSchema } from '../../shared/pegolotti-basket-draft-edit'
import {
  pegolottiRecipeStoreUnit,
  type PegolottiRecipeArchiveDetail,
  type PegolottiRecipeArchiveIngredient,
  type PegolottiRecipeArchiveProvenance,
  type PegolottiRecipeArchiveUnit,
  type PegolottiRecipeNeedsPreview,
  type PegolottiRecipePreparationIssue,
  type PegolottiRecipePreparationLine,
  type PegolottiRecipePreparationRequest,
  type PegolottiRecipeStoreLink
} from '../../shared/pegolotti-recipe-archive'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'

type HistoricalRecipe = Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
type Fraction = { numerator: bigint; denominator: bigint }

export type GptRecipeNeedBinding = PegolottiRecipeStoreLink
type Issue = PegolottiRecipePreparationIssue

type Group = {
  binding: GptRecipeNeedBinding
  amount: Fraction
  ingredientIds: string[]
  bindingProofs: Set<string>
}

const digest = /^[a-f0-9]{64}$/u

function reduced(numerator: bigint, denominator: bigint): Fraction {
  let a = numerator
  let b = denominator
  while (b) {
    const remainder = a % b
    a = b
    b = remainder
  }
  return { numerator: numerator / a, denominator: denominator / a }
}

function decimal(value: number): Fraction {
  const [coefficient, exponent = '0'] = String(value).split('e') as [string, string?]
  const [integer, fraction = ''] = coefficient.split('.')
  const digits = BigInt(`${integer}${fraction}`)
  const shift = Number(exponent) - fraction.length
  return shift >= 0
    ? reduced(digits * 10n ** BigInt(shift), 1n)
    : reduced(digits, 10n ** BigInt(-shift))
}

function add(left: Fraction, right: Fraction): Fraction {
  return reduced(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator
  )
}

function positivePortions(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0 && value <= 100_000
}

function documented(
  evidence: PegolottiRecipeArchiveProvenance[string] | undefined,
  sources: ReadonlySet<string>
): boolean {
  return (
    evidence?.status === 'confirmed' ||
    (evidence?.status === 'observed' &&
      evidence.sources.some((source) => sources.has(source.sourceId)))
  )
}

function recipeUnitDivisor(
  from: PegolottiRecipeArchiveUnit,
  to: PegolottiStoreUnit
): bigint | null {
  return pegolottiRecipeStoreUnit(from) === to ? (from === to ? 1n : 1_000n) : null
}

// GPT restaurant-domain applies portion scaling, same-dimension conversion, and quantity / (1 − loss).
function ingredientAmount(
  quantity: number,
  portions: Fraction,
  lossPercent: number,
  divisor: bigint
) {
  const value = decimal(quantity)
  const loss = decimal(lossPercent)
  const full = 100n * loss.denominator
  return reduced(
    value.numerator * portions.numerator * full,
    value.denominator * portions.denominator * divisor * (full - loss.numerator)
  )
}

function documentedIngredientValues(
  line: PegolottiRecipeArchiveIngredient,
  sources: ReadonlySet<string>
): { quantity: number; lossPercent: number } | Issue['reason'] {
  const { quantity, lossPercent, provenance } = line
  if (
    quantity === null ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    line.quantitySuggestion ||
    !documented(provenance.quantity, sources) ||
    provenance.unit?.status === 'proposed'
  ) {
    return 'unconfirmed-quantity'
  }
  if (
    !Number.isFinite(lossPercent) ||
    lossPercent < 0 ||
    lossPercent > 99.99 ||
    (lossPercent > 0 && !documented(provenance.lossPercent, sources))
  ) {
    return 'unconfirmed-loss'
  }
  if (!pegolottiRecipeStoreUnit(line.unit)) {
    return 'unconfirmed-quantity'
  }
  return { quantity, lossPercent }
}

export function recipeConfirmationIssues(
  recipe: HistoricalRecipe
): PegolottiRecipePreparationIssue[] {
  const sources = new Set(recipe.sources.map(({ id }) => id))
  const issues: PegolottiRecipePreparationIssue[] = []
  if (
    !positivePortions(recipe.declaredPortions) ||
    !documented(recipe.provenance.portions, sources)
  ) {
    issues.push({ ingredientId: null, reason: 'invalid-portions' })
  }
  if (recipe.ingredients.length === 0) {
    issues.push({ ingredientId: null, reason: 'missing-ingredients' })
  }
  for (const line of recipe.ingredients) {
    if (line.optional) {
      continue
    }
    const values = documentedIngredientValues(line, sources)
    if (typeof values === 'string') {
      issues.push({ ingredientId: line.id, reason: values })
    }
  }
  return issues
}

function projectIngredient(
  line: PegolottiRecipeArchiveIngredient,
  portions: Fraction,
  sources: ReadonlySet<string>,
  bindings: readonly GptRecipeNeedBinding[]
): { binding: GptRecipeNeedBinding; amount: Fraction } | Issue['reason'] {
  if (line.preparationId) {
    return 'sub-preparation-unsupported'
  }
  if (line.optional) {
    return 'optional-ingredient'
  }
  const values = documentedIngredientValues(line, sources)
  if (typeof values === 'string') {
    return values
  }
  const { quantity, lossPercent } = values
  const matching = bindings.filter(({ ingredientNeedId }) => ingredientNeedId === line.needId)
  const binding = matching[0]
  if (matching.length > 1) {
    return 'ambiguous-store-link'
  }
  if (!binding || !digest.test(binding.proofDigest)) {
    return 'missing-store-link'
  }
  const divisor = recipeUnitDivisor(line.unit, binding.unit)
  return divisor === null
    ? 'unit-conversion-unsupported'
    : { binding, amount: ingredientAmount(quantity, portions, lossPercent, divisor) }
}

function draftLine({
  binding,
  amount,
  ingredientIds,
  bindingProofs
}: Group): PegolottiRecipePreparationLine | null {
  const resolution = binding.unit === 'piece' ? 1n : 1_000n
  const numerator = amount.numerator * resolution
  const rounded = numerator % amount.denominator !== 0n
  const steps = (numerator + amount.denominator - 1n) / amount.denominator
  const draftQuantity = Number(steps) / Number(resolution)
  const { productId, productName, unit } = binding
  const draft = pegolottiBasketNeedSchema.safeParse({
    productId,
    quantity: draftQuantity,
    maximumQuantity: draftQuantity
  })
  if (!draft.success) {
    return null
  }
  return {
    productId,
    productName,
    unit,
    ingredientIds,
    bindingProofs: [...bindingProofs],
    exactQuantity: { numerator: String(amount.numerator), denominator: String(amount.denominator) },
    draftQuantity,
    roundedUp: rounded
  }
}

export function previewGptRecipeNeeds(
  {
    profileId,
    recipe,
    bindings
  }: {
    profileId: string
    recipe: HistoricalRecipe
    bindings: readonly GptRecipeNeedBinding[]
  },
  request: PegolottiRecipePreparationRequest
): PegolottiRecipeNeedsPreview {
  function blocked(reason: Issue['reason']): PegolottiRecipeNeedsPreview {
    return { status: 'blocked', issues: [{ ingredientId: null, reason }] }
  }
  if (
    !profileId ||
    profileId !== request.profileId ||
    recipe.target.manifestDigest !== request.target.manifestDigest ||
    recipe.target.revision !== request.target.revision ||
    recipe.target.recipeId !== request.target.recipeId
  ) {
    return blocked('wrong-target')
  }
  const sources = new Set(recipe.sources.map(({ id }) => id))
  if (
    !positivePortions(request.portions) ||
    !positivePortions(recipe.declaredPortions) ||
    !documented(recipe.provenance.portions, sources)
  ) {
    return blocked('invalid-portions')
  }
  if (recipe.kind === 'preparation') {
    return blocked('sub-preparation-unsupported')
  }
  if (recipe.recipeStatus !== 'confirmed') {
    return blocked('unconfirmed-recipe')
  }
  if (recipe.ingredients.length === 0) {
    return blocked('missing-ingredients')
  }
  const desired = decimal(request.portions)
  const declared = decimal(recipe.declaredPortions)
  const portions = reduced(
    desired.numerator * declared.denominator,
    desired.denominator * declared.numerator
  )
  const groups = new Map<string, Group>()
  const issues: Issue[] = []
  for (const line of recipe.ingredients) {
    const projected = projectIngredient(line, portions, sources, bindings)
    if (typeof projected === 'string') {
      issues.push({ ingredientId: line.id, reason: projected })
      continue
    }
    const { binding, amount } = projected
    const group = groups.get(binding.productId)
    if (!group) {
      groups.set(binding.productId, {
        binding,
        amount,
        ingredientIds: [line.id],
        bindingProofs: new Set([binding.proofDigest])
      })
      continue
    }
    if (group.binding.unit !== binding.unit || group.binding.productName !== binding.productName) {
      issues.push({ ingredientId: line.id, reason: 'ambiguous-store-link' })
      continue
    }
    group.amount = add(group.amount, amount)
    group.ingredientIds.push(line.id)
    group.bindingProofs.add(binding.proofDigest)
  }
  const lines: PegolottiRecipePreparationLine[] = []
  for (const group of groups.values()) {
    const line = draftLine(group)
    if (!line) {
      issues.push({
        ingredientId: group.ingredientIds[0] ?? null,
        reason: 'quantity-outside-draft'
      })
    } else {
      lines.push(line)
    }
  }
  if (issues.length > 0) {
    return { status: 'blocked', issues }
  }
  return {
    status: 'preview',
    recipe: request,
    lines,
    requiresRoundingReview: lines.some(({ roundedUp }) => roundedUp)
  }
}
