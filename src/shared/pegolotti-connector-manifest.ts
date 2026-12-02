import * as z from 'zod'
import {
  pegolottiConnectorCheckoutSchema,
  validateCheckoutNavigation
} from './pegolotti-connector-checkout'
import {
  cartRoute,
  dispatchOffer,
  isPrestaShopCategoryPath,
  loginPath,
  parameter,
  htmlPreview,
  route,
  unsupportedPreview
} from './pegolotti-connector-routes'
import {
  createConnectorCartWritesSchema,
  pegolottiConnectorCartVariantsSchema,
  validateConnectorCartContract
} from './pegolotti-connector-cart-writes'
import {
  connectorProjectionSchema,
  connectorResponseRoleNames,
  connectorResponseRoles,
  connectorScriptId,
  validateConnectorResponseProjections
} from './pegolotti-connector-projection'
import { pegolottiConnectorRecipeSamplesSchema } from './pegolotti-connector-recipe-samples'

const connectorIdentity = {
  name: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} &.'’()-]*$/u),
  origin: z
    .url()
    .max(240)
    .refine((value) => {
      const url = URL.parse(value)
      return (
        url !== null &&
        value === url.origin &&
        url.protocol === 'https:' &&
        !url.port &&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) &&
        !/\.(?:local|localhost|internal|test|example|invalid)$/.test(url.hostname)
      )
    })
}

export const pegolottiConnectorInvoiceImportSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('portal') }),
  z.strictObject({ mode: z.literal('manual'), reason: z.string().trim().min(1).max(360) })
])

export const pegolottiConnectorPromotionsSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('catalogue'), coverage: z.enum(['listed', 'partial']) }),
  z.strictObject({ mode: z.literal('unavailable'), reason: z.string().trim().min(1).max(360) })
])

const prestaShopCatalogueSchema = z.strictObject({
  indexPath: z.union([z.literal('/'), route]),
  categoryPaths: z
    .array(route.refine(isPrestaShopCategoryPath))
    .min(1)
    .max(256)
    .refine((paths) => new Set(paths).size === paths.length)
})

export const pegolottiDeclarativeSupplierManifestSchema = z
  .strictObject({
    version: z.literal(1),
    ...connectorIdentity,
    loginPath,
    routes: z.strictObject({
      account: route,
      catalogue: route,
      orders: route,
      invoices: route.optional(),
      invoicePdf: route.optional(),
      cart: route,
      cartMutation: cartRoute
    }),
    invoiceImport: pegolottiConnectorInvoiceImportSchema.optional(),
    promotions: pegolottiConnectorPromotionsSchema.optional(),
    dispatchOffer: dispatchOffer.optional(),
    orderSource: z.enum(['portal', 'invoice']),
    prestashopDocuments: z.literal(true).optional(),
    prestashopCatalogue: prestaShopCatalogueSchema.optional(),
    queryParameters: z
      .strictObject({ catalogueCursor: parameter.optional(), invoiceId: parameter.optional() })
      .optional(),
    responses: connectorResponseRoles(connectorProjectionSchema).optional(),
    htmlJson: connectorResponseRoles(connectorScriptId).optional(),
    htmlDom: connectorResponseRoles(z.literal(true)).optional(),
    cartVariants: pegolottiConnectorCartVariantsSchema.optional(),
    cartWrites: createConnectorCartWritesSchema(cartRoute).optional(),
    prestashopCart: z.literal(true).optional(),
    checkout: pegolottiConnectorCheckoutSchema.optional(),
    recipe: pegolottiConnectorRecipeSamplesSchema.optional(),
    portalPreview: z.discriminatedUnion('kind', [htmlPreview, unsupportedPreview]).optional()
  })
  .superRefine((manifest, context) => {
    const { routes, portalPreview } = manifest
    const catalogue = manifest.prestashopCatalogue
    if (
      catalogue &&
      (catalogue.indexPath === manifest.loginPath ||
        catalogue.categoryPaths.includes(catalogue.indexPath) ||
        catalogue.categoryPaths[0] !== routes.catalogue ||
        manifest.queryParameters?.catalogueCursor !== 'page' ||
        manifest.htmlDom?.catalogue !== true ||
        manifest.htmlJson?.catalogue !== undefined)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['prestashopCatalogue'],
        message:
          'Le catalogue PrestaShop utilise un index distinct et des catégories HTML paginées.'
      })
    }
    if (
      manifest.prestashopDocuments &&
      (manifest.orderSource !== 'portal' ||
        !manifest.invoiceImport ||
        routes.invoices ||
        routes.invoicePdf ||
        manifest.queryParameters?.invoiceId ||
        (['account', 'orders', 'invoices'] as const).some(
          (role) =>
            manifest.responses?.[role] || manifest.htmlDom?.[role] || manifest.htmlJson?.[role]
        ))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['prestashopDocuments'],
        message:
          'La lecture PrestaShop utilise les chemins compte et commandes observés et le mode de facturation déclaré.'
      })
    }
    validateCheckoutNavigation(
      manifest.checkout,
      routes.cart,
      [
        manifest.loginPath,
        routes.account,
        routes.catalogue,
        catalogue?.indexPath,
        ...(catalogue?.categoryPaths ?? []),
        routes.orders,
        routes.invoices,
        routes.invoicePdf,
        routes.cartMutation,
        manifest.dispatchOffer?.path,
        portalPreview?.kind === 'html' ? portalPreview.path : undefined,
        ...Object.values(manifest.cartWrites ?? {}).map((operation) => operation?.path)
      ],
      context
    )
    if (manifest.invoiceImport?.mode === 'manual') {
      if (
        routes.invoices ||
        routes.invoicePdf ||
        manifest.queryParameters?.invoiceId ||
        manifest.responses?.invoices ||
        manifest.htmlDom?.invoices ||
        manifest.htmlJson?.invoices ||
        manifest.recipe?.invoices !== undefined
      ) {
        context.addIssue({
          code: 'custom',
          path: ['invoiceImport'],
          message: 'L’import manuel ne peut déclarer aucune lecture de factures sur le portail.'
        })
      }
    } else if (!manifest.prestashopDocuments) {
      for (const key of ['invoices', 'invoicePdf'] as const) {
        if (!routes[key]) {
          context.addIssue({
            code: 'custom',
            path: ['routes', key],
            message:
              'L’import depuis le portail demande la liste et le téléchargement des factures.'
          })
        }
      }
      if (manifest.recipe && manifest.recipe.invoices === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['recipe', 'invoices'],
          message: 'La recette doit inclure une réponse du portail pour les factures.'
        })
      }
    }
    if (
      portalPreview?.kind === 'html' &&
      [
        manifest.loginPath,
        routes.account,
        routes.orders,
        routes.invoices,
        routes.invoicePdf,
        routes.cart,
        routes.cartMutation
      ].some((path) => path?.replace(/\/$/, '') === portalPreview.path.replace(/\/$/, ''))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['portalPreview', 'path'],
        message: 'L’aperçu doit afficher une page distincte du compte, des achats et du panier.'
      })
    }
    const offerPath = manifest.dispatchOffer?.path.replace(/\/$/, '')
    if (
      offerPath !== undefined &&
      [
        manifest.loginPath,
        portalPreview?.kind === 'html' ? portalPreview.path : undefined,
        ...Object.values(routes),
        ...Object.values(manifest.cartWrites ?? {}).map((operation) => operation?.path)
      ].some((path) => path?.replace(/\/$/, '') === offerPath)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['dispatchOffer', 'path'],
        message: 'L’offre à jour demande une route de lecture distincte.'
      })
    }
    if (
      (manifest.recipe &&
        Boolean(manifest.recipe.dispatchOffers) !== Boolean(manifest.dispatchOffer)) ||
      (!manifest.dispatchOffer &&
        (manifest.responses?.offer || manifest.htmlJson?.offer || manifest.htmlDom?.offer))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['dispatchOffer'],
        message:
          'La recette et l’extraction de l’offre doivent correspondre à la capacité déclarée.'
      })
    }
    validateConnectorResponseProjections(manifest, context)
    const custom =
      manifest.cartWrites ||
      Object.values(manifest.queryParameters ?? {}).some(Boolean) ||
      connectorResponseRoleNames.some(
        (role) => manifest.responses?.[role] || manifest.htmlJson?.[role]
      )
    if (custom && !manifest.recipe) {
      context.addIssue({
        code: 'custom',
        path: ['recipe'],
        message: 'Le format du portail demande ses propres données de recette.'
      })
    }
    if (
      manifest.recipe &&
      !manifest.prestashopDocuments &&
      manifest.orderSource === 'portal' &&
      manifest.recipe.orders === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['recipe', 'orders'],
        message: 'La recette doit inclure une réponse du portail pour les commandes.'
      })
    }
    validateConnectorCartContract(manifest, context)
    if (
      manifest.prestashopCart &&
      (routes.cart !== routes.cartMutation ||
        manifest.responses?.cart ||
        manifest.htmlDom?.cart ||
        manifest.htmlJson?.cart)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['prestashopCart'],
        message: 'Le panier natif PrestaShop utilise la même route en lecture et en écriture.'
      })
    }
    const checks = manifest.recipe?.promotionChecks
    if (manifest.recipe && (manifest.promotions?.mode === 'catalogue') !== Boolean(checks)) {
      context.addIssue({
        code: 'custom',
        path: ['recipe', 'promotionChecks'],
        message:
          'La recette adaptée doit vérifier les promotions uniquement si le catalogue les expose.'
      })
    }
  })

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
    routes: odooRoutes,
    checkout: pegolottiConnectorCheckoutSchema.optional(),
    portalPreview: z
      .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('odoo') }), unsupportedPreview])
      .optional()
  })
  .refine(({ routes }) => routes.cart === `${routes.catalogue}/cart`, {
    path: ['routes', 'cart'],
    message: 'La lecture du panier doit correspondre à la boutique Odoo.'
  })
  .superRefine(({ checkout, routes }, context) => {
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

export const pegolottiConnectorManifestSchema = z.discriminatedUnion('version', [
  pegolottiDeclarativeSupplierManifestSchema,
  pegolottiOdooSupplierManifestSchema
])

export const pegolottiEasyCmdSupplierManifestSchema = z.strictObject({
  version: z.literal(4),
  protocol: z.literal('easycmd'),
  ...connectorIdentity,
  documents: z
    .strictObject({
      orderDetails: z.literal(true).optional(),
      invoices: z
        .strictObject({
          listPath: route,
          pdfPath: route,
          idParameter: parameter
        })
        .optional()
    })
    .optional()
})

export type PegolottiEasyCmdSupplierManifest = z.infer<
  typeof pegolottiEasyCmdSupplierManifestSchema
>
export type PegolottiEasyCmdInvoiceSource = NonNullable<
  NonNullable<PegolottiEasyCmdSupplierManifest['documents']>['invoices']
>
export type PegolottiDeclarativeSupplierManifest = z.infer<
  typeof pegolottiDeclarativeSupplierManifestSchema
>
export type PegolottiOdooSupplierManifest = z.infer<typeof pegolottiOdooSupplierManifestSchema>
export type PegolottiConnectorManifest = z.infer<typeof pegolottiConnectorManifestSchema>
