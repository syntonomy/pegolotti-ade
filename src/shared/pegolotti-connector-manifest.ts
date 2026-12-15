import {
  connectorProgramsSchema,
  validateConnectorProgramProtocols
} from './pegolotti-connector-program'
import * as z from 'zod'
import { pegolottiConnectorSiteIdentity as connectorIdentity } from './pegolotti-connector-linked-site'
import { pegolottiOdooSupplierManifestSchema } from './pegolotti-connector-odoo-manifest'

export { pegolottiOdooSupplierManifestSchema } from './pegolotti-connector-odoo-manifest'
import {
  pegolottiConnectorCheckoutSchema,
  validateCheckoutNavigation
} from './pegolotti-connector-checkout'
import {
  cartRoute,
  dispatchOffer,
  prestaShopCatalogueSchema,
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
import {
  pegolottiInvoiceLayoutSchema,
  validateConnectorInvoiceLayout
} from './pegolotti-connector-invoice-layout'
import {
  connectorRenderedNetworkSchema,
  validateConnectorRenderedNetwork
} from './pegolotti-connector-rendered-network'
import {
  pegolottiConnectorInvoiceImportSchema,
  validateConnectorDocumentImport
} from './pegolotti-connector-document-import'
import { validateConnectorReadOnlyManifest } from './pegolotti-connector-readonly'
import {
  pegolottiSupplierOrderRequirementsSchema,
  validateSupplierOrderRequirementSources
} from './pegolotti-supplier-order-requirements'
import { pegolottiSupplierDeliveryTermsSchema } from './pegolotti-supplier-delivery-terms'
import {
  pegolottiConnectorOrderEntrySchema,
  validateConnectorOrderEntry
} from './pegolotti-connector-ordering'

export { pegolottiConnectorInvoiceImportSchema } from './pegolotti-connector-document-import'

export const pegolottiConnectorPromotionsSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('catalogue'), coverage: z.enum(['listed', 'partial']) }),
  z.strictObject({ mode: z.literal('unavailable'), reason: z.string().trim().min(1).max(360) })
])

export const pegolottiDeclarativeSupplierManifestSchema = z
  .strictObject({
    version: z.literal(1),
    mode: z.literal('catalogue-read-only').optional(),
    catalogueCoverage: z.enum(['partial', 'complete']).optional(),
    ...connectorIdentity,
    loginPath,
    routes: z.strictObject({
      account: route,
      catalogue: route,
      orders: route.optional(),
      invoices: route.optional(),
      invoicePdf: route.optional(),
      cart: route.optional(),
      cartMutation: cartRoute.optional()
    }),
    invoiceImport: pegolottiConnectorInvoiceImportSchema.optional(),
    invoiceLayout: pegolottiInvoiceLayoutSchema.optional(),
    promotions: pegolottiConnectorPromotionsSchema.optional(),
    dispatchOffer: dispatchOffer.optional(),
    orderSource: z.enum(['portal', 'invoice']),
    prestashopAccount: z.literal(true).optional(),
    prestashopDocuments: z.literal(true).optional(),
    prestashopCatalogue: prestaShopCatalogueSchema.optional(),
    queryParameters: z
      .strictObject({ catalogueCursor: parameter.optional(), invoiceId: parameter.optional() })
      .optional(),
    responses: connectorResponseRoles(connectorProjectionSchema).optional(),
    programs: connectorProgramsSchema.optional(),
    htmlJson: connectorResponseRoles(connectorScriptId).optional(),
    htmlDom: connectorResponseRoles(z.literal(true)).optional(),
    renderedNetwork: connectorRenderedNetworkSchema.optional(),
    cartVariants: pegolottiConnectorCartVariantsSchema.optional(),
    cartWrites: createConnectorCartWritesSchema(cartRoute).optional(),
    prestashopCart: z.literal(true).optional(),
    orderEntry: pegolottiConnectorOrderEntrySchema.optional(),
    checkout: pegolottiConnectorCheckoutSchema.optional(),
    orderRequirements: pegolottiSupplierOrderRequirementsSchema.optional(),
    deliveryTerms: pegolottiSupplierDeliveryTermsSchema.optional(),
    recipe: pegolottiConnectorRecipeSamplesSchema.optional(),
    portalPreview: z.discriminatedUnion('kind', [htmlPreview, unsupportedPreview]).optional()
  })
  .superRefine((manifest, context) => {
    const { routes, portalPreview } = manifest
    validateSupplierOrderRequirementSources(manifest, context)
    validateConnectorOrderEntry(manifest, context)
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
    validateConnectorProgramProtocols(manifest, context)
    validateConnectorRenderedNetwork(manifest, context)
    validateConnectorDocumentImport(manifest, context)
    validateConnectorInvoiceLayout(manifest, context)
    validateConnectorResponseProjections(manifest, context)
    if (
      manifest.recipe &&
      !manifest.prestashopDocuments &&
      !manifest.prestashopAccount &&
      manifest.recipe.account === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['recipe', 'account'],
        message: 'La recette doit inclure une réponse du portail pour le compte.'
      })
    }
    if (validateConnectorReadOnlyManifest(manifest, context)) {
      return
    }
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
    if (routes.cart !== undefined) {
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
          manifest.prestashopCart ? undefined : routes.cartMutation,
          manifest.dispatchOffer?.path,
          portalPreview?.kind === 'html' ? portalPreview.path : undefined,
          ...Object.values(manifest.cartWrites ?? {}).map((operation) => operation?.path)
        ],
        context
      )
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
    const custom =
      manifest.programs ||
      manifest.renderedNetwork ||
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

export const pegolottiConnectorManifestSchema = z.discriminatedUnion('version', [
  pegolottiDeclarativeSupplierManifestSchema,
  pegolottiOdooSupplierManifestSchema
])

export {
  pegolottiEasyCmdSupplierManifestSchema,
  type PegolottiEasyCmdSupplierManifest,
  type PegolottiEasyCmdInvoiceSource
} from './pegolotti-connector-easycmd-manifest'

export type PegolottiDeclarativeSupplierManifest = z.infer<
  typeof pegolottiDeclarativeSupplierManifestSchema
>
export type PegolottiOdooSupplierManifest = z.infer<typeof pegolottiOdooSupplierManifestSchema>
export type PegolottiConnectorManifest = z.infer<typeof pegolottiConnectorManifestSchema>
