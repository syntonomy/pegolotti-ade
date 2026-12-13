import * as z from 'zod'
import type { PegolottiCatalogueProduct } from './pegolotti-catalogue'

const id = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[^\s\p{Cc}\p{Cf}]+$/u)
export const PEGOLOTTI_CART_MAX_QUANTITY = 10_000
export const pegolottiCartQuantity = z.number().positive().max(PEGOLOTTI_CART_MAX_QUANTITY)
export const pegolottiCartScopeFingerprint = z
  .string()
  .regex(/^[a-f0-9]{64}$/u)
  .optional()

const catalogueCartTarget = {
  quantity: z.number().min(0).max(PEGOLOTTI_CART_MAX_QUANTITY),
  scopeFingerprint: pegolottiCartScopeFingerprint
}
export const pegolottiCatalogueCartQuantitySchema = z.union([
  z.strictObject({ ...catalogueCartTarget, productId: id }),
  z.strictObject({ ...catalogueCartTarget, lineId: id })
])

export function isPegolottiCatalogueQuantityValid(
  quantity: number,
  rules: Pick<PegolottiCatalogueProduct, 'minQuantity' | 'quantityStep'>
): boolean {
  return Number.isSafeInteger(quantity) && isPegolottiCartQuantityValid(quantity, rules)
}

export function isPegolottiCartQuantityValid(
  quantity: number,
  { minQuantity, quantityStep }: Pick<PegolottiCatalogueProduct, 'minQuantity' | 'quantityStep'>
): boolean {
  const steps = (quantity - (minQuantity ?? 0)) / (quantityStep || 1)
  return (
    pegolottiCartQuantity.safeParse(quantity).success &&
    (minQuantity == null || quantity >= minQuantity) &&
    (!quantityStep || Math.abs(steps - Math.round(steps)) < 1e-9)
  )
}

export const pegolottiCartChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), productId: id, quantity: pegolottiCartQuantity }).strict(),
  z.object({ kind: z.literal('remove'), lineId: id }).strict(),
  z
    .object({ kind: z.literal('set-quantity'), lineId: id, quantity: pegolottiCartQuantity })
    .strict(),
  z.object({ kind: z.literal('set-variant'), lineId: id, productId: id }).strict()
])
