import * as z from 'zod'
import { pegolottiConnectorIdentity as connectorIdentity } from './pegolotti-connector-identity'
import {
  pegolottiConnectorCheckoutSchema,
  validateCheckoutNavigation
} from './pegolotti-connector-checkout'
import { unsupportedPreview } from './pegolotti-connector-routes'
import {
  pegolottiSupplierOrderRequirementsSchema,
  validateSupplierOrderRequirementSources
} from './pegolotti-supplier-order-requirements'
import { pegolottiSupplierDeliveryTermsSchema } from './pegolotti-supplier-delivery-terms'
import {
  pegolottiInvoiceLayoutSchema,
  validateConnectorInvoiceLayout
} from './pegolotti-connector-invoice-layout'
import { pegolottiConnectorRecipeInvoiceTextsSchema } from './pegolotti-connector-recipe-samples'

const odooRoutes = z.strictObject({
  account: z.string().regex(/^(?:\/[a-z]{2}(?:[-_][A-Za-z]{2})?)?\/my(?:\/home)?$/),
  login: z.literal('/web/login'),
  catalogue: z.string().regex(/^(?:\/[a-z]{2}(?:[-_][A-Za-z]{2})?)?\/shop$/),
  invoices: z.string().regex(/^(?:\/[a-z]{2}(?:[-_][A-Za-z]{2})?)?\/my\/invoices$/),
  cart: z.string().regex(/^(?:\/[a-z]{2}(?:[-_][A-Za-z]{2})?)?\/shop\/cart$/),
  cartAdd: z.literal('/shop/cart/add'),
  cartUpdate: z.literal('/shop/cart/update'),
  variant: z.literal('/website_sale/get_combination_info')
})

export const pegolottiOdooSupplierManifestSchema = z
  .strictObject({
    version: z.literal(2),
    protocol: z.literal('odoo-website-sale'),
    ...connectorIdentity,
    orderSource: z.literal('invoice'),
    invoiceIssuer: connectorIdentity.name.min(2),
    invoiceLayout: pegolottiInvoiceLayoutSchema.optional(),
    // The Odoo fixture is fixed, so a recipe only carries the invoices its layout must read.
    recipe: z.strictObject({ invoiceTexts: pegolottiConnectorRecipeInvoiceTextsSchema }).optional(),
    routes: odooRoutes,
    checkout: pegolottiConnectorCheckoutSchema.optional(),
    orderRequirements: pegolottiSupplierOrderRequirementsSchema.optional(),
    deliveryTerms: pegolottiSupplierDeliveryTermsSchema.optional(),
    portalPreview: z
      .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('odoo') }), unsupportedPreview])
      .optional()
  })
  .refine(({ routes }) => routes.cart === `${routes.catalogue}/cart`, {
    path: ['routes', 'cart'],
    message: 'La lecture du panier doit correspondre à la boutique Odoo.'
  })
  .superRefine((manifest, context) => {
    const { checkout, routes } = manifest
    validateSupplierOrderRequirementSources(manifest, context)
    validateConnectorInvoiceLayout(manifest, context)
    validateCheckoutNavigation(
      checkout,
      routes.cart,
      [
        routes.login,
        routes.account,
        routes.catalogue,
        routes.invoices,
        routes.cartAdd,
        routes.cartUpdate,
        routes.variant
      ],
      context
    )
  })
