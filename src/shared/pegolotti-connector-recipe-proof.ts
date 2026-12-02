import * as z from 'zod'
import { pegolottiConnectorCartVariantsSchema } from './pegolotti-connector-cart-writes'
import { pegolottiConnectorCheckoutSchema } from './pegolotti-connector-checkout'
import {
  pegolottiConnectorInvoiceImportSchema,
  pegolottiConnectorPromotionsSchema
} from './pegolotti-connector-manifest'

export const pegolottiConnectorRecipeProofSchema = z.strictObject({
  source: z.literal('fixture'),
  session: z.literal('verified'),
  catalogue: z
    .array(z.enum(['pagination', 'references', 'variants', 'packaging', 'prices', 'attributes']))
    .min(1)
    .max(6),
  invoices: pegolottiConnectorInvoiceImportSchema,
  promotions: pegolottiConnectorPromotionsSchema.optional(),
  dispatchOffer: z.literal('recipe-verified').optional(),
  orders: z.enum(['portal', 'invoice']),
  cart: z
    .array(z.enum(['read', 'add', 'set-quantity', 'set-variant', 'remove']))
    .min(1)
    .max(5),
  cartVariants: pegolottiConnectorCartVariantsSchema.optional(),
  checkout: pegolottiConnectorCheckoutSchema.optional(),
  portalPreview: z
    .discriminatedUnion('status', [
      z.strictObject({ status: z.literal('recipe-verified') }),
      z.strictObject({
        status: z.literal('unsupported'),
        reason: z.string().trim().min(1).max(360)
      })
    ])
    .optional()
})

export type PegolottiConnectorRecipeProof = z.infer<typeof pegolottiConnectorRecipeProofSchema>

export const pegolottiEasyCmdPortalProofSchema = z.strictObject({
  source: z.literal('portal'),
  protocol: z.literal('easycmd'),
  session: z.literal('verified'),
  catalogue: z.literal('sample-verified'),
  orderEntry: z.literal('direct')
})

export type PegolottiEasyCmdPortalProof = z.infer<typeof pegolottiEasyCmdPortalProofSchema>
