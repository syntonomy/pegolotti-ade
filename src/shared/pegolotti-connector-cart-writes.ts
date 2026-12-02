import * as z from 'zod'
import type { PegolottiConnectorRecipeSamples } from './pegolotti-connector-recipe-samples'

const source = z.enum(['productId', 'lineId', 'quantity', 'currentProductId', 'currentQuantity'])
type CartFieldSource = z.infer<typeof source>

const forbiddenLiteral =
  /(?:checkout|payment|placeorder|submitorder|confirmorder|validateorder|createorder|purchase)/i
const safeName = z
  .string()
  .regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/)
  .refine((key) => !['__proto__', 'prototype', 'constructor'].includes(key))
  .refine((key) => !forbiddenLiteral.test(key.replace(/[-_]/g, '')))
const target = z.array(safeName).min(1).max(5)
const scalar = z.union([
  z
    .string()
    .max(128)
    .refine((value) => !forbiddenLiteral.test(value.replace(/[^A-Za-z]/g, ''))),
  z.number().min(-1_000_000_000).max(1_000_000_000),
  z.boolean(),
  z.null()
])
const field = z.union([
  z.strictObject({ to: target, from: source }),
  z.strictObject({ to: target, value: scalar })
])

export const pegolottiConnectorCartVariantsSchema = z.strictObject({
  mode: z.literal('unavailable'),
  reason: z.string().trim().min(1).max(360)
})

function operation(
  path: z.ZodType<string>,
  allowed: readonly CartFieldSource[],
  required: readonly (readonly CartFieldSource[])[]
) {
  return z
    .strictObject({
      path,
      encoding: z.enum(['json', 'form']),
      fields: z.array(field).min(1).max(24)
    })
    .superRefine(({ fields }, ctx) => {
      const sources = fields.flatMap((f) => ('from' in f ? [f.from] : []))
      const targets = fields.map(({ to }) => to.join('.'))
      const duplicateOrNested = targets.some((key, index) =>
        targets.some(
          (other, otherIndex) =>
            index !== otherIndex && (key === other || key.startsWith(`${other}.`))
        )
      )
      if (duplicateOrNested) {
        ctx.addIssue({ code: 'custom', path: ['fields'], message: 'Champs panier en conflit.' })
      }
      if (
        sources.some((value) => !allowed.includes(value)) ||
        required.some((choices) => choices.every((value) => !sources.includes(value)))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['fields'],
          message: 'Données du panier manquantes ou incompatibles avec cette opération.'
        })
      }
    })
}

export function createConnectorCartWritesSchema(path: z.ZodType<string>) {
  const line = ['lineId', 'currentProductId'] as const
  const current = [...line, 'currentQuantity'] as const
  return z.strictObject({
    add: operation(path, ['productId', 'quantity'], [['productId'], ['quantity']]),
    remove: operation(path, current, [line]),
    'set-quantity': operation(path, [...current, 'quantity'], [line, ['quantity']]),
    'set-variant': operation(path, [...current, 'productId'], [line, ['productId']]).optional()
  })
}

export function validateConnectorCartContract(
  {
    cartVariants,
    cartWrites,
    prestashopCart,
    recipe
  }: {
    cartVariants?: z.infer<typeof pegolottiConnectorCartVariantsSchema>
    cartWrites?: z.infer<ReturnType<typeof createConnectorCartWritesSchema>>
    prestashopCart?: true
    recipe?: PegolottiConnectorRecipeSamples
  },
  context: z.RefinementCtx
): void {
  if (prestashopCart) {
    if (!cartVariants || cartWrites || recipe?.cart || recipe?.writes) {
      context.addIssue({
        code: 'custom',
        path: ['prestashopCart'],
        message:
          'Le panier natif PrestaShop fournit sa recette et exclut les écritures déclaratives.'
      })
    }
    return
  }
  if (cartWrites && Boolean(cartWrites['set-variant']) === Boolean(cartVariants)) {
    context.addIssue({
      code: 'custom',
      path: ['cartWrites', 'set-variant'],
      message: 'La requête de changement de variante doit correspondre à la capacité du panier.'
    })
  }
  const operations = cartVariants ? 3 : 4
  if (recipe && recipe.cart?.length !== operations + 1) {
    context.addIssue({
      code: 'custom',
      path: ['recipe', 'cart'],
      message: 'La recette doit montrer le panier initial et son état après chaque modification.'
    })
  }
  if ((cartWrites && !recipe?.writes) || (recipe?.writes && recipe.writes.length !== operations)) {
    context.addIssue({
      code: 'custom',
      path: ['recipe', 'writes'],
      message: 'La recette doit préciser les requêtes des modifications déclarées du panier.'
    })
  }
}
