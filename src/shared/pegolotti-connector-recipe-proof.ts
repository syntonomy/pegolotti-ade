import { pegolottiSupplierOrderRequirementsSchema } from './pegolotti-supplier-order-requirements'
import * as z from 'zod'
import { pegolottiConnectorCartVariantsSchema } from './pegolotti-connector-cart-writes'
import { pegolottiConnectorCheckoutSchema } from './pegolotti-connector-checkout'
import { pegolottiConnectorCheckoutProofSchema } from './pegolotti-connector-checkout-proof'
import { pegolottiConnectorOrderEntrySchema } from './pegolotti-connector-ordering'
import {
  pegolottiConnectorInvoiceImportSchema,
  pegolottiConnectorPromotionsSchema
} from './pegolotti-connector-manifest'

export const pegolottiConnectorLiveReadProofSchema = z.strictObject({
  accountKey: z.string().trim().min(1).max(512),
  catalogueRead: z
    .strictObject({
      complete: z.boolean(),
      pages: z.number().int().nonnegative(),
      products: z.number().int().nonnegative(),
      pricedProducts: z.number().int().nonnegative(),
      imageUrls: z.number().int().nonnegative(),
      minimums: z.number().int().nonnegative(),
      quantitySteps: z.number().int().nonnegative(),
      stockEvidence: z.number().int().nonnegative()
    })
    .optional(),
  cartRead: z.literal(true).optional(),
  checkout: pegolottiConnectorCheckoutProofSchema.optional(),
  orderRequirements: pegolottiSupplierOrderRequirementsSchema.optional(),
  ordersRead: z
    .strictObject({
      listed: z.number().int().nonnegative(),
      detailed: z.number().int().nonnegative(),
      lines: z.number().int().nonnegative(),
      sampled: z.literal(true)
    })
    .optional(),
  invoicesRead: z
    .strictObject({
      documents: z.number().int().nonnegative(),
      pdfsVerified: z.number().int().min(0).max(1),
      deferredPdfReads: z.number().int().nonnegative(),
      sampled: z.literal(true)
    })
    .optional(),
  offerRead: z.strictObject({ products: z.literal(1), sampled: z.literal(true) }).optional(),
  promotionsRead: z
    .strictObject({
      products: z.number().int().nonnegative(),
      coverage: z.enum(['listed', 'partial']),
      sampled: z.literal(true)
    })
    .optional()
})
export type PegolottiConnectorLiveReadProof = z.infer<typeof pegolottiConnectorLiveReadProofSchema>

export const pegolottiConnectorRecipeProofSchema = z
  .strictObject({
    scope: z.literal('catalogue-read-only').optional(),
    catalogueCoverage: z.enum(['partial', 'complete']).optional(),
    source: z.literal('fixture'),
    liveRead: pegolottiConnectorLiveReadProofSchema.optional(),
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
      .min(0)
      .max(5),
    cartVariants: pegolottiConnectorCartVariantsSchema.optional(),
    orderEntry: pegolottiConnectorOrderEntrySchema.optional(),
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
  .superRefine((proof, context) => {
    const limited = proof.scope === 'catalogue-read-only'
    if (
      limited
        ? proof.catalogueCoverage === undefined ||
          proof.cart.length !== 0 ||
          proof.catalogue.includes('pagination') !== (proof.catalogueCoverage === 'complete') ||
          !proof.catalogue.includes('references') ||
          !proof.catalogue.includes('prices') ||
          proof.invoices.mode !== 'manual' ||
          proof.orders !== 'invoice' ||
          proof.checkout?.state !== 'unavailable' ||
          Boolean(
            proof.cartVariants || proof.dispatchOffer || proof.promotions?.mode === 'catalogue'
          )
        : proof.catalogueCoverage !== undefined || proof.cart.length === 0
    ) {
      context.addIssue({
        code: 'custom',
        message: 'La preuve doit correspondre aux seules capacités vérifiées.'
      })
    }
  })

export type PegolottiConnectorRecipeProof = z.infer<typeof pegolottiConnectorRecipeProofSchema>

export const pegolottiEasyCmdPortalProofSchema = z
  .strictObject({
    source: z.literal('portal'),
    protocol: z.literal('easycmd'),
    accountKey: pegolottiConnectorLiveReadProofSchema.shape.accountKey.optional(),
    session: z.literal('verified'),
    catalogue: z.literal('sample-verified'),
    orderEntry: z.enum(['direct', 'editable-draft']),
    orderDraft: z
      .strictObject({
        source: z.literal('native-observation'),
        form: z.literal('editable-with-separate-submit'),
        routes: z.literal('verified'),
        cart: z.strictObject({
          operations: z.array(z.string().min(1).max(64)).min(1).max(32),
          restored: z.literal(true),
          verifiedAt: z.number().finite().nonnegative().optional(),
          build: z
            .string()
            .regex(/^[a-f0-9]{12,64}$/)
            .optional()
        })
      })
      .optional()
  })
  .superRefine((proof, context) => {
    if (
      (proof.orderEntry === 'editable-draft' &&
        (!proof.accountKey ||
          !proof.orderDraft ||
          !['read', 'set-quantity', 'restore'].every((operation) =>
            proof.orderDraft!.cart.operations.includes(operation)
          ))) ||
      (proof.orderEntry === 'direct' && proof.orderDraft)
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Le brouillon exige sa qualification native et sa sonde réelle restaurée sur le même compte.'
      })
    }
  })

export type PegolottiEasyCmdPortalProof = z.infer<typeof pegolottiEasyCmdPortalProofSchema>
